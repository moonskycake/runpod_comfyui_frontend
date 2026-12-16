// 所有编辑仅作用于弹窗草稿，父页面负责检查模板和写回。
(function () {
  'use strict';
  const library = window.PromptLibrary;
  const tokens = window.PromptTokens;
  const tabs = { tags: '标签', characters: '角色', presets: '预设', local: '我的' };
  const fields = { prompt: '正向', negative_prompt: '负向' };
  const randomGroups = ['style', 'composition', 'lighting', 'environment', 'weather'];

  window.PromptAssistant = {
    template: '#prompt-assistant-template',
    props: ['session', 'presets', 'snippets', 'options', 'locked'],
    emits: ['close', 'apply', 'save', 'copy'],
    data() {
      return {
        tabs, fields, tab: 'tags', query: '', group: 'style', expanded: false,
        includeTraits: true, limit: 80, field: this.session.field,
        draft: { ...this.session.original }, fragment: '', mode: 'edit',
        undo: [], saveName: '', saveKind: 'snippet', showSave: false,
        mobileEditor: false, fullscreen: false
      };
    },
    computed: {
      editing() { return this.mode === 'edit'; },
      changed() {
        return Object.keys(this.draft).some(k => this.draft[k] !== this.session.original[k]);
      },
      dirty() { return this.changed || !!this.fragment; },
      text() { return this.editing ? this.draft[this.field] : this.fragment; },
      selected() { return tokens.split(this.text); },
      selectedKeys() { return new Set(this.selected.map(item => tokens.key(item.name))); },
      groups() {
        return library.categories.filter(c => this.expanded || !c.id.startsWith('nsfw_'));
      },
      items() {
        const query = tokens.key(this.query.trim());
        const matches = value => !query || tokens.key(value).includes(query);
        if (this.tab === 'characters') {
          return library.characters.filter(c => matches(`${c.name} ${c.tag} ${c.game} ${c.gameTag}`));
        }
        if (this.tab === 'presets') {
          return library.presets.filter(p => matches(`${p.name} ${p.desc}`));
        }
        if (this.tab === 'local') {
          return [
            ...this.presets.map(p => ({ name: p.name, desc: '本地预设', value: p[this.field] })),
            ...this.snippets.map(s => ({ name: s.name, desc: '本地片段', value: s.text }))
          ].filter(item => typeof item.value === 'string' && item.value.trim()
            && matches(`${item.name} ${item.value}`));
        }
        const groups = query ? this.groups : this.groups.filter(c => c.id === this.group);
        return groups.flatMap(c => c.tags).filter(t => matches(`${t.en} ${t.zh}`));
      },
      canApply() {
        return !this.locked && (this.editing ? this.changed : !!this.fragment.trim());
      },
      applyLabel() {
        if (this.editing) return '应用修改';
        return this.mode === 'append' ? '追加到末尾' : '插入光标';
      }
    },
    watch: {
      items() {
        this.limit = 80;
        if (this.$refs.results) this.$refs.results.scrollTop = 0;
      },
      expanded(enabled) {
        if (!enabled && this.group.startsWith('nsfw_')) this.group = 'style';
      }
    },
    methods: {
      tagKey(value) { return tokens.key(value); },
      switchTab(tab) {
        this.tab = tab;
        this.query = '';
      },
      update(text, typing = false) {
        if (text === this.text) return;
        // 手写时合并连续的输入，避免每次击键都复制整个提示词。
        const last = this.undo[this.undo.length - 1];
        if (!typing || !last?.typing || last.field !== this.field || last.mode !== this.mode) {
          this.undo.push({ field: this.field, mode: this.mode, text: this.text, typing });
          if (this.undo.length > 40) this.undo.shift();
        }
        if (this.editing) this.draft[this.field] = text;
        else this.fragment = text;
      },
      undoEdit() {
        const last = this.undo.pop();
        if (!last) return;
        this.mode = last.mode;
        this.field = last.field;
        if (this.editing) this.draft[this.field] = last.text;
        else this.fragment = last.text;
      },
      formatTag(value) {
        let text = this.options.keepUnderscore ? value : value.replace(/_/g, ' ');
        if (this.options.escapeParentheses) text = text.replace(/(?<!\\)[()]/g, '\\$&');
        return text;
      },
      add(tags) {
        this.update(tokens.append(this.text, tags.map(tag => this.formatTag(tag))));
      },
      addQuery() {
        this.update(tokens.append(this.text, [this.query]));
        this.query = '';
      },
      pick(item, weighted) {
        if (this.tab === 'local') {
          this.update(tokens.append(this.text, tokens.split(item.value).map(t => t.raw)));
        } else if (this.tab === 'presets') {
          this.add(item.tags.map(t => t.en));
        } else if (this.tab === 'characters') {
          const tags = [item.tag, item.gameTag].filter(Boolean);
          if (this.includeTraits) tags.push(...item.auto.map(t => t.en));
          this.add(tags);
        } else {
          const existing = this.selected.find(t => tokens.key(t.name) === tokens.key(item.en));
          if (existing) this.remove(existing);
          else if (weighted) {
            this.update(tokens.append(this.text, [`(${this.formatTag(item.en)}:1.2)`]));
          } else this.add([item.en]);
        }
      },
      randomize() {
        const negative = this.field === 'negative_prompt';
        const groups = library.categories.filter(c => negative
          ? c.id === 'negative' : randomGroups.includes(c.id));
        const result = [];
        for (const group of groups) {
          const pool = group.tags.filter(t => !['nsfw', 'sensitive', 'explicit'].includes(t.en)
            && !this.selectedKeys.has(tokens.key(t.en)));
          for (let n = negative ? 4 : 1; n && pool.length; n--) {
            result.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0].en);
          }
        }
        this.add(result);
      },
      remove(token) { this.update(tokens.remove(this.text, token)); },
      adjust(token, delta) { this.update(tokens.adjust(this.text, token, delta)); },
      save() {
        this.$emit('save', {
          name: this.saveName, kind: this.editing ? this.saveKind : 'snippet',
          values: this.draft, field: this.field, text: this.text
        });
      },
      apply() {
        if (!this.canApply) return;
        this.$emit('apply', {
          mode: this.mode, values: this.draft, field: this.field, fragment: this.fragment
        });
      }
    }
  };
})();
