/**
 * 提示词纯文本工具测试（无依赖，直接 node 运行）
 * 运行：node tests/prompt-tokens.test.js
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const PromptTokens = require(path.join(__dirname, '..', 'js', 'prompt-tokens.js'));
const source = fs.readFileSync(path.join(__dirname, '..', 'js', 'prompt-tokens.js'), 'utf8');
const sandbox = { window: {} };
vm.createContext(sandbox);
vm.runInContext(source, sandbox, { filename: 'prompt-tokens.js' });
assert.ok(sandbox.window.PromptTokens, '浏览器环境导出 window.PromptTokens');
assert.strictEqual(typeof sandbox.window.PromptTokens.split, 'function');

let checks = 0;
function check(condition, message) {
  assert.ok(condition, message);
  checks++;
}
function eq(actual, expected, message) {
  assert.deepStrictEqual(actual, expected, message);
  checks++;
}

// ===== split =====
const basics = PromptTokens.split('  masterpiece, (best quality:1.2)，1girl\nsolo  ');
eq(basics.map(t => ({ raw: t.raw, name: t.name, weight: t.weight })), [
  { raw: 'masterpiece', name: 'masterpiece', weight: 1 },
  { raw: '(best quality:1.2)', name: 'best quality', weight: 1.2 },
  { raw: '1girl', name: '1girl', weight: 1 },
  { raw: 'solo', name: 'solo', weight: 1 }
], '按逗号、中文逗号、换行拆分并解析明确权重');
check(basics[1].start === 15 && basics[1].end === 33, 'start/end 为去空白后的下标');
check(basics[1].raw === '  masterpiece, (best quality:1.2)，1girl\nsolo  '.slice(15, 33), 'raw=text.slice(start,end)');
eq(PromptTokens.split('a, , b,').map(t => t.raw), ['a', 'b'], '跳过空白段');
eq(PromptTokens.split(''), [], '空文本返回空数组');

const nested = '(masterpiece, (best quality:1.2)), (tag:1.3)';
eq(PromptTokens.split(nested).map(t => t.raw), ['(masterpiece, (best quality:1.2))', '(tag:1.3)'], '保留括号内逗号与嵌套');
eq(PromptTokens.split('a \\, b, c').map(t => t.raw), ['a \\, b', 'c'], '转义逗号不拆分');
eq(PromptTokens.split('a \\(x, y\\), b').map(t => t.raw), ['a \\(x', 'y\\)', 'b'], '转义括号不参与嵌套且转义原样保留');
eq(PromptTokens.split('(a \\(x, y\\):1.2)').map(t => t.raw), ['(a \\(x, y\\):1.2)'], '括号内转义内容不拆分');
eq(PromptTokens.split('<lora:foo,bar:0.8>, 1girl').map(t => t.raw), ['<lora:foo,bar:0.8>', '1girl'], '保留 LoRA 与内部逗号');
eq(PromptTokens.split('{red, blue}, [a, b], <lora:x:0.5>').map(t => t.raw),
  ['{red, blue}', '[a, b]', '<lora:x:0.5>'], '动态分组与 LoRA 保留');
eq(PromptTokens.split('artist:foo, (unknown [syntax], x)').map(t => t.raw),
  ['artist:foo', '(unknown [syntax], x)'], '未知语法原样保留');
eq(PromptTokens.split('(a, b:1.2)').map(t => ({ name: t.name, weight: t.weight })),
  [{ name: '(a, b:1.2)', weight: 1 }], '括号内多标签分组不误判为带权标签');
eq(PromptTokens.split('(nested (x:1.1):1.2)').map(t => ({ name: t.name, weight: t.weight })),
  [{ name: 'nested (x:1.1)', weight: 1.2 }], '嵌套显式权重取最外层');
eq(PromptTokens.split('( tag : 1.20 )').map(t => ({ raw: t.raw, name: t.name, weight: t.weight })),
  [{ raw: '( tag : 1.20 )', name: 'tag', weight: 1.2 }], '显式权重允许空白且不改写原文');

// ===== key =====
check(PromptTokens.key('Long_Hair') === PromptTokens.key('long hair'), '忽略大小写与下划线/空格差异');
check(PromptTokens.key('foo  bar') === PromptTokens.key('FOO_BAR'), '折叠多余空白');
check(PromptTokens.key('foo \\(bar\\)') === PromptTokens.key('foo (bar)'), '忽略转义圆括号差异');
check(PromptTokens.key('  A_B  ') === 'a b', '归一化结果稳定');

// ===== adjust =====
eq(PromptTokens.adjust('masterpiece, best quality', 'masterpiece', 0.1),
  '(masterpiece:1.1), best quality', '普通标签增加权重并只改目标项');
eq(PromptTokens.adjust('masterpiece, best quality', 'best_quality', -0.1),
  'masterpiece, (best quality:0.9)', '按归一化键定位并支持减少权重');
eq(PromptTokens.adjust('(masterpiece:1.2), 1girl', 'masterpiece', 0.1),
  '(masterpiece:1.3), 1girl', '修改显式权重保留原格式');
eq(PromptTokens.adjust('(masterpiece:1.2), 1girl', 'masterpiece', -0.1),
  '(masterpiece:1.1), 1girl', '显式权重按 0.1 步进');
eq(PromptTokens.adjust('(masterpiece:1.1), 1girl', 'masterpiece', -0.1),
  'masterpiece, 1girl', '权重回到 1 时还原为裸标签');
eq(PromptTokens.adjust('( tag : 1.2 )', 'tag', -0.1),
  '( tag : 1.1 )', '只替换权重数字，保留括号内空白格式');
eq(PromptTokens.adjust('(tag:2), 1girl', 'tag', 0.1), '(tag:2), 1girl', '权重上限限制');
eq(PromptTokens.adjust('(tag:0.1), 1girl', 'tag', -0.1), '(tag:0.1), 1girl', '权重下限限制');
eq(PromptTokens.adjust('(tag:1.9)', 'tag', 0.1), '(tag:2)', '接近上限时钳制到 2');
eq(PromptTokens.adjust('a, b, a', 'a', 0.1), '(a:1.1), b, a', '同名标签只改首个目标');
eq(PromptTokens.adjust('(a:1.2), (b:1.3)', PromptTokens.split('(a:1.2), (b:1.3)')[1], 0.1),
  '(a:1.2), (b:1.4)', '支持传入 split 返回的 token 对象');
eq(PromptTokens.adjust('\\(tag\\), <lora:x:0.8>', '\\(tag\\)', 0.1),
  '(\\(tag\\):1.1), <lora:x:0.8>', '转义标签与 LoRA 原样保留');
eq(PromptTokens.adjust('((a:1.1))', '((a:1.1))', 0.1), '((a:1.1):1.1)', '嵌套分组保持内部语法');
eq(PromptTokens.adjust('((a:1.1):1.2)', '(a:1.1)', -0.1), '((a:1.1):1.1)', '嵌套外层权重按 name 定位后保留内部语法');
eq(PromptTokens.adjust('((a:1.1):1.1)', '(a:1.1)', -0.1), '(a:1.1)', '外层权重回到 1 时还原内层标签');
eq(PromptTokens.adjust('a, b', 'missing', 0.1), 'a, b', '找不到 token 时原样返回');

// ===== remove =====
eq(PromptTokens.remove('a, b, c', 'b'), 'a, c', '删除中间项并清理一个分隔符');
eq(PromptTokens.remove('a, b, c', 'a'), 'b, c', '删除首项');
eq(PromptTokens.remove('a, b, c', 'c'), 'a, b', '删除末项');
eq(PromptTokens.remove('a，b，c', 'b'), 'a，c', '中文逗号删除保持样式');
eq(PromptTokens.remove('a\nb\nc', 'b'), 'a\nc', '换行分隔删除');
eq(PromptTokens.remove('a, b', 'only', 0), 'a, b', '找不到时不删除');
eq(PromptTokens.remove('  solo  ', 'solo'), '', '仅一项时删除后为空');
eq(PromptTokens.remove('(a:1.2), b', '(a:1.2)', 0), 'b', '可按原文匹配显式权重项');
eq(PromptTokens.remove('a, b, a', 'a'), 'b, a', '只删除首个匹配项');

// ===== append =====
eq(PromptTokens.append('', ['a', 'b']), 'a, b', '空文本追加');
eq(PromptTokens.append('a, b', ['c', 'd']), 'a, b, c, d', '普通追加多个');
eq(PromptTokens.append('a，b', ['c']), 'a，b，c', '沿用中文逗号');
eq(PromptTokens.append('a, b,', ['c']), 'a, b, c', '末尾逗号不产生重复逗号');
eq(PromptTokens.append('a, b, ', ['c']), 'a, b, c', '末尾逗号加空格保持原样');
eq(PromptTokens.append('a\nb\n', ['c', 'd']), 'a\nb\nc\nd', '换行使不添加逗号');
eq(PromptTokens.append('a\r\n', ['b', 'c']), 'a\r\nb\r\nc', '保留 CRLF 换行风格');
eq(PromptTokens.append('a, b', ['b', 'B', 'b ']), 'a, b', '已存在键不重复新增');
eq(PromptTokens.append('long_hair, solo', ['long hair', 'Long_Hair', '1girl']),
  'long_hair, solo, 1girl', '按归一化键去重且原文原样保留');
eq(PromptTokens.append('foo \\(bar\\)', ['foo (bar)', 'baz']),
  'foo \\(bar\\), baz', '转义圆括号差异去重');
eq(PromptTokens.append('spec,', ['a', 'a', 'b']), 'spec, a, b', '新增值之间也去重');
eq(PromptTokens.append('(masterpiece:1.2), 1girl', ['masterpiece', 'solo']),
  '(masterpiece:1.2), 1girl, solo', '显式权重标签按 name 去重');
eq(PromptTokens.append('  a, b  ', ['c']), '  a, b  , c', '原文严格原样保留为前缀');
eq(PromptTokens.append('a, b', []), 'a, b', '空新增列表返回原文');

console.log(`${checks} prompt-tokens checks passed`);
