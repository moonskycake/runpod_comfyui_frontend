/**
 * 联想菜单定位回归测试（无依赖，直接 node 运行）
 *
 * 运行：node tests/ac-menu-layout.test.js
 *
 * 说明：
 * - 直接从 js/main.js 切出 computeAcMenuLayout / resolvePromptFieldRows（不复制业务逻辑）
 * - 只断言纯函数的几何结果与行数下限，真实 CSS 定位需浏览器验收
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const MAIN_JS_PATH = path.join(ROOT, 'js', 'main.js');
const PLACEHOLDERS_PATH = path.join(ROOT, 'js', 'placeholders.js');

const mainJs = fs.readFileSync(MAIN_JS_PATH, 'utf8');
const sliceStart = mainJs.indexOf('function isCjkText');
const appStart = mainJs.indexOf('\nconst app = Vue.createApp');
if (sliceStart < 0 || appStart < 0) {
  console.error('无法从 js/main.js 抽取定位函数源码');
  process.exit(1);
}

const sandbox = { Number, Math, Object, Array, String, JSON };
vm.createContext(sandbox);
vm.runInContext(
  mainJs.slice(sliceStart, appStart) +
    '\n;globalThis.__LAYOUT = computeAcMenuLayout; globalThis.__ROWS = resolvePromptFieldRows;',
  sandbox,
  { filename: 'main.layout.slice.js' }
);

const computeAcMenuLayout = sandbox.__LAYOUT;
const resolvePromptFieldRows = sandbox.__ROWS;

// ---------- 断言 ----------
let pass = 0;
let fail = 0;
const failures = [];

function checkEq(actual, expected, label) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a === e) {
    pass++;
    return;
  }
  fail++;
  failures.push(`${label}\n    expected: ${e}\n    actual:   ${a}`);
}

function checkTrue(cond, label, detail) {
  if (cond) {
    pass++;
    return;
  }
  fail++;
  failures.push(`${label}${detail ? `\n    ${detail}` : ''}`);
}

function layout(anchorRect, viewportRect, extra) {
  return computeAcMenuLayout(Object.assign({ anchorRect, viewportRect }, extra || {}));
}

// 把布局结果还原成菜单矩形，便于断言「在所选侧且不出视口」
function menuRect(result) {
  const top = result.placement === 'top' ? result.anchorY - result.maxHeight : result.anchorY;
  return {
    top,
    bottom: top + result.maxHeight,
    left: result.left,
    right: result.left + result.width
  };
}

// ---------- 用例 ----------
{
  // 1. 下方空间充足：朝下，高度用满期望值
  const r = layout(
    { top: 100, bottom: 200, left: 40, width: 600 },
    { top: 0, left: 0, width: 1440, height: 900 }
  );
  checkEq(r.placement, 'bottom', '下方充足时朝下');
  checkEq(r.anchorY, 208, '朝下锚在输入框底部 + gap');
  checkEq(r.maxHeight, 360, '高度用满期望值');
  checkEq(r.width, 600, '宽度跟随输入框');
  checkEq(r.left, 40, '左对齐输入框');
}

{
  // 2. 输入框贴近视口底部：翻转向上
  const r = layout(
    { top: 800, bottom: 860, left: 20, width: 500 },
    { top: 0, left: 0, width: 1440, height: 900 }
  );
  checkEq(r.placement, 'top', '底部空间不足时向上翻转');
  checkEq(r.anchorY, 792, '朝上锚在输入框顶部 - gap');
  checkEq(r.maxHeight, 360, '上方够高时仍用满期望高度');
  const rect = menuRect(r);
  checkTrue(rect.bottom <= 800, '朝上时菜单落在输入框上方', JSON.stringify(rect));
  checkTrue(rect.top >= 0, '朝上时菜单不出视口顶部', JSON.stringify(rect));
}

{
  // 3. 上下都紧张：取较大一侧并收缩高度
  const r = layout(
    { top: 300, bottom: 400, left: 0, width: 400 },
    { top: 0, left: 0, width: 800, height: 490 }
  );
  // below = 490 - 400 - 8 = 82；above = 300 - 8 = 292
  checkEq(r.placement, 'top', '下方不够且上方更大时朝上');
  checkEq(r.maxHeight, 292, '高度收缩到可用空间');
  const rect = menuRect(r);
  checkTrue(rect.top >= 0 && rect.bottom <= 400, '收缩后的菜单仍在视口内且不压住输入框', JSON.stringify(rect));
}

{
  // 3b. 下方差一点点就够（353 vs 上方 354）：不翻转，避免无意义的跳动
  const r = layout(
    { top: 362, bottom: 539, left: 52, width: 553 },
    { top: 0, left: 0, width: 1440, height: 900 }
  );
  checkEq(r.placement, 'bottom', '下方已达到可接受高度时不翻转');
  checkEq(r.maxHeight, 353, '高度按下方可用空间收缩');
}

{
  // 3c. 下方刚好达到可接受高度（220）：仍然朝下
  const r = layout(
    { top: 100, bottom: 672, left: 0, width: 400 },
    { top: 0, left: 0, width: 800, height: 900 }
  );
  checkEq(r.placement, 'bottom', '下方刚好 220px 时朝下');
  checkEq(r.maxHeight, 220, '高度等于可用空间');
}

{
  // 4. 完全没空间：不返回布局（调用方据此不展示菜单）
  const r = layout(
    { top: 0, bottom: 900, left: 0, width: 600 },
    { top: 0, left: 0, width: 1440, height: 900 }
  );
  checkEq(r, null, '上下都放不下时返回 null');
}

{
  // 5. 窄锚点：宽度抬到最小宽度
  const r = layout(
    { top: 10, bottom: 60, left: 100, width: 120 },
    { top: 0, left: 0, width: 1440, height: 900 }
  );
  checkEq(r.width, 280, '窄输入框的菜单抬到最小宽度');
}

{
  // 6. 视口比最小宽度还窄：宽度夹到视口，且左边不出界
  const r = layout(
    { top: 10, bottom: 60, left: 150, width: 120 },
    { top: 0, left: 0, width: 200, height: 600 }
  );
  checkEq(r.width, 184, '极窄视口时宽度 = 视口宽 - 两侧留白');
  checkEq(r.left, 8, '左边夹到留白处');
}

{
  // 7. 右侧溢出：left 夹进视口
  const r = layout(
    { top: 10, bottom: 60, left: 900, width: 600 },
    { top: 0, left: 0, width: 1000, height: 600 }
  );
  checkEq(r.left, 1000 - r.width - 8, '右侧溢出时 left 夹进视口');
  checkTrue(r.left + r.width <= 1000 - 8 + 0.001, '菜单右边不出视口');
}

{
  // 8. 非零视口偏移（移动端 visualViewport.offsetTop/Left）
  const viewport = { top: 50, left: 30, width: 400, height: 500 };
  const r = layout({ top: 60, bottom: 120, left: 40, width: 300 }, viewport);
  // below = 50 + 500 - 120 - 8 = 422 >= 360 → bottom
  checkEq(r.placement, 'bottom', '带视口偏移时仍按可用空间判断');
  checkEq(r.anchorY, 128, '带视口偏移时锚点坐标不额外加偏移');
  checkTrue(r.left >= 30 + 8, '带视口偏移时 left 不小于视口左边界', String(r.left));
}

{
  // 9. 视口尺寸非法：不返回布局
  checkEq(layout({ top: 10, bottom: 60, left: 0, width: 100 }, { top: 0, left: 0, width: 0, height: 0 }), null, '视口尺寸为 0 时返回 null');
  checkEq(computeAcMenuLayout(null), null, '入参为空时返回 null');
}

{
  // 10. maxHeight 永不超过期望值，且始终为正
  const cases = [
    [{ top: 10, bottom: 60, left: 0, width: 300 }, { top: 0, left: 0, width: 800, height: 400 }],
    [{ top: 300, bottom: 350, left: 0, width: 300 }, { top: 0, left: 0, width: 800, height: 400 }],
    [{ top: 100, bottom: 100, left: 0, width: 300 }, { top: 0, left: 0, width: 800, height: 900 }]
  ];
  cases.forEach(([anchorRect, viewportRect], idx) => {
    const r = computeAcMenuLayout({ anchorRect, viewportRect, desiredMaxHeight: 360 });
    if (!r) {
      checkEq(r, null, `用例 ${idx} 返回 null（空间不足）`);
      return;
    }
    checkTrue(r.maxHeight > 0 && r.maxHeight <= 360, `用例 ${idx} maxHeight 在 (0, 360]`, String(r.maxHeight));
  });
}

// ---------- 行数下限 ----------
{
  checkEq(resolvePromptFieldRows('prompt', 4), 8, '正向提示词：模板给 4 行时抬到 8 行');
  checkEq(resolvePromptFieldRows('negative_prompt', 3), 6, '负面提示词：模板给 3 行时抬到 6 行');
  checkEq(resolvePromptFieldRows('prompt', 12), 12, '模板给更大行数时保留');
  checkEq(resolvePromptFieldRows('prompt', undefined), 8, '缺失行数时用下限');
  checkEq(resolvePromptFieldRows('negative_prompt', 0), 6, '非法行数时用下限');
  checkEq(resolvePromptFieldRows('seed', 2), 2, '非提示词字段保持原值');
  checkEq(resolvePromptFieldRows('seed', 0), 3, '非提示词字段非法值时回退 3');
}

{
  // placeholders.js 的默认值本身也要达标
  const src = fs.readFileSync(PLACEHOLDERS_PATH, 'utf8');
  const promptRows = /prompt:\s*\{[\s\S]*?rows:\s*(\d+)/.exec(src);
  const negativeRows = /negative_prompt:\s*\{[\s\S]*?rows:\s*(\d+)/.exec(src);
  checkTrue(!!promptRows && Number(promptRows[1]) >= 8, 'placeholders.js 正向提示词默认 ≥ 8 行', promptRows && promptRows[1]);
  checkTrue(!!negativeRows && Number(negativeRows[1]) >= 6, 'placeholders.js 负面提示词默认 ≥ 6 行', negativeRows && negativeRows[1]);

  // 应用层必须套用下限（否则只改常量无效）
  checkTrue(
    mainJs.includes('rows: resolvePromptFieldRows(p.name, p.rows)'),
    'promptPlaceholders 套用 resolvePromptFieldRows'
  );
  checkTrue(
    !mainJs.includes('position-absolute start-0 top-100'),
    '菜单不再使用 Bootstrap 工具类定位（会被 !important 顶掉 fixed 定位）'
  );
}

// ---------- 结果 ----------
if (fail > 0) {
  console.error(`\n${fail} 项失败：\n`);
  failures.forEach((f) => console.error('  - ' + f));
  console.error(`\n通过 ${pass} 项，失败 ${fail} 项`);
  process.exit(1);
}
console.log(`联想菜单定位测试通过：${pass} 项`);
