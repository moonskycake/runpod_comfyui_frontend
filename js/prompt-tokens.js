/**
 * PromptTokens
 * 离线提示词纯文本工具：顶层拆分、键归一化、权重增减、删除与追加。
 * 只做文本变换，不解析或改写未知语法。
 */

(function () {
  const WEIGHT_MIN = 0.1;
  const WEIGHT_MAX = 2;
  const DEFAULT_SEP = ', ';

  function isWhitespace(ch) {
    return /\s/.test(ch);
  }

  // 仅把形如 <lora:name:0.8> 的尖括号当作嵌套，避免普通小于号吞掉后续分隔符
  function isLoraOpener(text, index) {
    if (text[index] !== '<') return false;
    const head = /^<\s*[A-Za-z_][\w.-]*\s*:/.test(text.slice(index, index + 64));
    if (!head) return false;
    for (let i = index + 1; i < text.length; i++) {
      if (text[i] === '\\') {
        i++;
        continue;
      }
      if (text[i] === '\n') return false;
      if (text[i] === '>') return true;
    }
    return false;
  }

  function pushBracket(stack, ch) {
    if (ch === '(') stack.push(')');
    else if (ch === '[') stack.push(']');
    else if (ch === '{') stack.push('}');
  }

  function popBracket(stack, ch) {
    if (stack.length && stack[stack.length - 1] === ch) stack.pop();
  }

  function findMatchingOuterParen(raw) {
    if (raw[0] !== '(') return -1;
    const stack = [')'];
    for (let i = 1; i < raw.length; i++) {
      const ch = raw[i];
      if (ch === '\\') {
        i++;
        continue;
      }
      if (ch === '<' && isLoraOpener(raw, i)) {
        stack.push('>');
        continue;
      }
      if (ch === '(' || ch === '[' || ch === '{') {
        pushBracket(stack, ch);
        continue;
      }
      if (ch === ')' || ch === ']' || ch === '}' || ch === '>') {
        if (stack.length && stack[stack.length - 1] === ch) {
          stack.pop();
          if (stack.length === 0) return i === raw.length - 1 ? i : -1;
        }
      }
    }
    return -1;
  }

  // 解析明确的 (tag:1.2)；顶层含逗号/换行的分组不当作带权标签
  function parseExplicitWeight(raw) {
    const close = findMatchingOuterParen(raw);
    if (close !== raw.length - 1) return null;
    const inner = raw.slice(1, -1);
    const stack = [];
    let colon = -1;
    for (let i = 0; i < inner.length; i++) {
      const ch = inner[i];
      if (ch === '\\') {
        i++;
        continue;
      }
      if (ch === '<' && isLoraOpener(inner, i)) {
        stack.push('>');
        continue;
      }
      if (ch === '(' || ch === '[' || ch === '{') {
        pushBracket(stack, ch);
        continue;
      }
      if (ch === ')' || ch === ']' || ch === '}' || ch === '>') {
        popBracket(stack, ch);
        continue;
      }
      if (stack.length === 0) {
        if (ch === ',' || ch === '，' || ch === '\n') return null;
        if (ch === ':') colon = i;
      }
    }
    if (colon === -1) return null;
    const namePart = inner.slice(0, colon).trim();
    if (!namePart) return null;
    const tail = inner.slice(colon + 1);
    const match = /^(\s*)([+-]?(?:\d+(?:\.\d*)?|\.\d+))(\s*)$/.exec(tail);
    if (!match) return null;
    const weight = Number(match[2]);
    if (!Number.isFinite(weight)) return null;
    const numberStart = 1 + colon + 1 + match[1].length;
    const numberEnd = numberStart + match[2].length;
    return { name: namePart, weight, numberStart, numberEnd };
  }

  function hasTopLevelSeparator(text) {
    const stack = [];
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (ch === '\\') {
        i++;
        continue;
      }
      if (ch === '<' && isLoraOpener(text, i)) {
        stack.push('>');
        continue;
      }
      if (ch === '(' || ch === '[' || ch === '{') {
        pushBracket(stack, ch);
        continue;
      }
      if (ch === ')' || ch === ']' || ch === '}' || ch === '>') {
        popBracket(stack, ch);
        continue;
      }
      if (stack.length === 0 && (ch === ',' || ch === '，' || ch === '\n')) return true;
    }
    return false;
  }

  function scanInternal(text) {
    const s = typeof text === 'string' ? text : (text == null ? '' : String(text));
    const tokens = [];
    const separators = [];
    const stack = [];
    let segStart = 0;

    function addSegment(segEnd) {
      let start = segStart;
      let end = segEnd;
      while (start < end && isWhitespace(s[start])) start++;
      while (end > start && isWhitespace(s[end - 1])) end--;
      if (start >= end) return;
      const raw = s.slice(start, end);
      const parsed = parseExplicitWeight(raw);
      tokens.push({
        raw,
        start,
        end,
        name: parsed ? parsed.name : raw,
        weight: parsed ? parsed.weight : 1
      });
    }

    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (ch === '\\') {
        i++;
        continue;
      }
      if (ch === '<' && isLoraOpener(s, i)) {
        stack.push('>');
        continue;
      }
      if (ch === '(' || ch === '[' || ch === '{') {
        pushBracket(stack, ch);
        continue;
      }
      if (ch === ')' || ch === ']' || ch === '}' || ch === '>') {
        popBracket(stack, ch);
        continue;
      }
      // 只在顶层分隔符处断开；括号、转义、LoRA 内的逗号原样保留
      if (stack.length === 0 && (ch === ',' || ch === '，' || ch === '\n')) {
        addSegment(i);
        separators.push({ char: ch, index: i });
        segStart = i + 1;
      }
    }
    addSegment(s.length);
    return { text: s, tokens, separators };
  }

  function split(text) {
    return scanInternal(text).tokens;
  }

  function key(name) {
    let s = String(name == null ? '' : name);
    // 转义圆括号与未转义写法视为同一键，不改动任何原文
    s = s.replace(/\\([()])/g, '$1');
    return s.replace(/_/g, ' ').toLowerCase().replace(/\s+/g, ' ').trim();
  }

  function findTarget(text, token) {
    const info = scanInternal(text);
    const tokens = info.tokens;
    if (!tokens.length) return null;
    if (token && typeof token === 'object') {
      if (Number.isInteger(token.start) && Number.isInteger(token.end)) {
        const bySpan = tokens.findIndex(t =>
          t.start === token.start && t.end === token.end &&
          (token.raw === undefined || t.raw === token.raw)
        );
        if (bySpan !== -1) return { info, index: bySpan, token: tokens[bySpan] };
      }
      const k = key(token.name !== undefined ? token.name : token.raw);
      if (!k) return null;
      const index = tokens.findIndex(t => key(t.name) === k);
      return index === -1 ? null : { info, index, token: tokens[index] };
    }
    if (typeof token !== 'string') return null;
    const keys = new Set();
    if (token) {
      keys.add(key(token));
      const parsed = split(token);
      if (parsed.length === 1) keys.add(key(parsed[0].name));
    }
    if (!keys.size) return null;
    let index = tokens.findIndex(t => keys.has(key(t.name)));
    if (index === -1) {
      index = tokens.findIndex(t => keys.has(key(t.raw)) || t.raw === token);
    }
    return index === -1 ? null : { info, index, token: tokens[index] };
  }

  function roundWeight(weight) {
    return Math.round(weight * 10) / 10;
  }

  function formatWeight(weight) {
    return String(roundWeight(weight));
  }

  function clampWeight(weight) {
    return Math.min(WEIGHT_MAX, Math.max(WEIGHT_MIN, weight));
  }

  function adjust(text, token, delta) {
    const s = typeof text === 'string' ? text : (text == null ? '' : String(text));
    const found = findTarget(s, token);
    if (!found) return s;
    const deltaNum = Number(delta);
    if (!Number.isFinite(deltaNum) || deltaNum === 0) return s;

    const target = found.token;
    const raw = target.raw;
    const explicit = parseExplicitWeight(raw);
    const currentWeight = explicit ? explicit.weight : 1;
    const newWeight = roundWeight(clampWeight(roundWeight(currentWeight + deltaNum)));
    if (Math.abs(newWeight - currentWeight) < 1e-9) return s;

    let replacement;
    if (explicit) {
      // 权重回到 1 时去掉权重标注，还原为裸标签
      if (newWeight === 1) {
        replacement = explicit.name;
      } else {
        replacement = raw.slice(0, explicit.numberStart) + formatWeight(newWeight) +
          raw.slice(explicit.numberEnd);
      }
    } else if (newWeight === 1) {
      return s;
    } else {
      const close = findMatchingOuterParen(raw);
      const canReuseParens = close === raw.length - 1 &&
        raw.slice(1, -1).trim() !== '' &&
        !hasTopLevelSeparator(raw.slice(1, -1));
      if (canReuseParens) {
        replacement = raw.slice(0, -1) + ':' + formatWeight(newWeight) + ')';
      } else {
        replacement = '(' + raw + ':' + formatWeight(newWeight) + ')';
      }
    }

    return s.slice(0, target.start) + replacement + s.slice(target.end);
  }

  function remove(text, token) {
    const s = typeof text === 'string' ? text : (text == null ? '' : String(text));
    const found = findTarget(s, token);
    if (!found) return s;
    const tokens = found.info.tokens;
    if (tokens.length === 1) return '';
    const target = found.token;
    if (found.index < tokens.length - 1) {
      // 删除 token 及其后一个分隔符和空白，保留前面的分隔符风格
      const next = tokens[found.index + 1];
      return s.slice(0, target.start) + s.slice(next.start);
    }
    const prev = tokens[found.index - 1];
    return s.slice(0, prev.end);
  }

  function detectJoinSeparator(info) {
    const separators = info.separators;
    if (!separators.length) return DEFAULT_SEP;
    const last = separators[separators.length - 1];
    if (last.char === '，') return '，';
    if (last.char === '\n') {
      return last.index > 0 && info.text[last.index - 1] === '\r' ? '\r\n' : '\n';
    }
    return DEFAULT_SEP;
  }

  function append(text, values) {
    const original = typeof text === 'string' ? text : (text == null ? '' : String(text));
    if (!Array.isArray(values)) return original;
    const info = scanInternal(original);
    const seen = new Set();
    for (const t of info.tokens) seen.add(key(t.name));

    const additions = [];
    for (const value of values) {
      if (typeof value !== 'string') continue;
      const trimmed = value.trim();
      if (!trimmed) continue;
      const parsed = split(trimmed);
      const k = key(parsed.length === 1 ? parsed[0].name : trimmed);
      if (!k || seen.has(k)) continue;
      seen.add(k);
      additions.push(trimmed);
    }
    if (!additions.length) return original;

    const joinSep = detectJoinSeparator(info);
    const joined = additions.join(joinSep);
    if (!original) return joined;

    const trailing = /([,，\n])([ \t]*)$/.exec(original);
    if (trailing) {
      const needsSpace = trailing[1] === ',' && trailing[2] === '' && joinSep === DEFAULT_SEP;
      return original + (needsSpace ? ' ' : '') + joined;
    }
    if (!info.tokens.length) return original + joined;
    return original + joinSep + joined;
  }

  const PromptTokens = {
    split,
    key,
    adjust,
    remove,
    append
  };

  if (typeof window !== 'undefined') {
    window.PromptTokens = PromptTokens;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = PromptTokens;
  }
})();
