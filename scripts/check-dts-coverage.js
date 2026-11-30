#!/usr/bin/env node

/**
 * 校验 scriptable.d.ts 与官方文档的覆盖度
 * 抓取 scriptable.app 官方 API 参考页，与 scriptable.d.ts 双向对比，
 * 输出缺失成员（官方有、d.ts 无）与多余成员（d.ts 有、官方无）
 *
 * 手动运行：pnpm check:dts
 */

import { readFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import ts from 'typescript';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const dtsPath = resolve(__dirname, '../scriptable.d.ts');
const docsOrigin = 'https://scriptable.app';

/**
 * 已知的多余成员白名单
 * 官方文档不再单列、但真机可用的 API（如 Location.current() 返回的实例属性）
 * 官方文档恢复这些成员后应从白名单中移除
 */
const KNOWN_EXTRA = new Set([
  'WidgetImage.imageAlignment',
  'FileManager.setModificationDate',
  'FileManager.bookmarkPath',
  'Image.getPixelColor',
  'DocumentPicker.openMultiple',
  'CallbackURL.url',
  'CalendarEvent.url',
  'RecurrenceRule.weeklyOnDays',
  'Device.isMac',
  'Notification.launchURL',
  'Notification.attachments',
  'Notification.targetContentIdentifier',
  'Mail.compose',
  'Speech.stop',
  'Speech.isSpeaking',
  'Speech.supportedLanguages',
  'Speech.setRate',
  'Speech.setPitch',
  'Speech.setVolume',
  'DateFormatter.timeZone',
  'DateFormatter.useRelativeDateFormatting',
  'DateFormatter.usesShortStandaloneWeekdaySymbols',
  'Location.setAllowsBackgroundLocationUpdates',
]);

/** 带退避重试的 fetch，规避偶发连接超时 */
async function fetchWithRetry(url, retries = 3) {
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fetch(url, { signal: AbortSignal.timeout(60000) });
    } catch (error) {
      if (attempt === retries) throw error;
      await new Promise(resolve => setTimeout(resolve, 1000 * 2 ** attempt));
    }
  }
}

/** 从官方文档首页提取所有 API 参考页路径 */
async function fetchReferencePaths() {
  const res = await fetchWithRetry(`${docsOrigin}/docs/`);
  if (!res.ok) {
    throw new Error(`获取文档首页失败: HTTP ${res.status}`);
  }
  const html = await res.text();
  const paths = [...new Set(html.match(/href="\/docs\/reference\/[a-z]+\/"/g) || [])];
  return paths.map(p => p.replace(/href="|"/g, ''));
}

/** 提取参考页的类名与成员签名（基于侧边栏 TOC，含正文渲染缺失的成员） */
function parseReferencePage(html) {
  const h1 = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/);
  const className = h1 ? htmlEntities.decode(h1[1].replace(/<[^>]+>/g, '')).trim() : null;
  const seen = new Set();
  const members = [];
  const itemRe = /<li style="--depth:\s*(\d);"[^>]*><a href="#([^"]+)"[^>]*><span[^>]*>([^<]*)<\/span><\/a><\/li>/g;
  let match;
  while ((match = itemRe.exec(html)) !== null) {
    const text = htmlEntities.decode(match[3].replace(/<[^>]+>/g, '')).trim();
    const key = `${match[2]}|${text}`;
    if (match[2] === '_top' || seen.has(key)) continue;
    seen.add(key);
    // 跳过构造函数，方法取括号前的名称，属性取完整标识符
    if (text.startsWith('new ')) continue;
    const name = text.match(/^(?:[A-Za-z_$][\w$]*)\s*\(/)
      ? text.match(/^([A-Za-z_$][\w$]*)\s*\(/)[1]
      : /^[A-Za-z_$][\w$]*$/.test(text)
        ? text
        : null;
    if (name) members.push(name);
  }
  return { className, members };
}

const htmlEntities = {
  decode(text) {
    return text
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'");
  },
};

/** 提取类成员名，constructor 不参与对比 */
function memberNames(members) {
  const names = new Set();
  for (const member of members) {
    const { name } = member;
    if (!name || name === 'constructor') continue;
    if (ts.isIdentifier(name) || ts.isPrivateIdentifier(name)) {
      names.add(name.text);
    }
  }
  return names;
}

/** 解析 scriptable.d.ts（TypeScript AST），返回 { 类名: Set<成员名> } */
function parseDts(source) {
  const result = {};
  const sourceFile = ts.createSourceFile('scriptable.d.ts', source, ts.ScriptTarget.Latest, true);

  const visit = node => {
    // declare global { ... } 模块声明
    if (ts.isModuleDeclaration(node) && node.name.text === 'global' && node.body && ts.isModuleBlock(node.body)) {
      for (const stmt of node.body.statements) {
        if (ts.isClassDeclaration(stmt) && stmt.name) {
          result[stmt.name.text] = memberNames(stmt.members);
        } else if (ts.isFunctionDeclaration(stmt) && stmt.name) {
          result[stmt.name.text] = new Set();
        } else if (ts.isVariableStatement(stmt)) {
          for (const decl of stmt.declarationList.declarations) {
            // const config: { ... } / const args: { ... } 的类型字面量成员
            const typeMembers =
              decl.type && ts.isTypeLiteralNode(decl.type)
                ? decl.type.members
                : decl.initializer && ts.isObjectLiteralExpression(decl.initializer)
                  ? decl.initializer.properties
                  : [];
            result[decl.name.getText()] = memberNames(typeMembers);
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return result;
}

/** 分批并发抓取 */
async function fetchAllPages(paths) {
  const pages = [];
  const failed = [];
  const batchSize = 6;
  for (let i = 0; i < paths.length; i += batchSize) {
    const batch = paths.slice(i, i + batchSize);
    process.stdout.write(`⏳ 抓取进度 ${Math.min(i + batchSize, paths.length)}/${paths.length}\r`);
    const results = await Promise.all(
      batch.map(async path => {
        try {
          const res = await fetchWithRetry(`${docsOrigin}${path}`);
          if (!res.ok) {
            console.warn(`\n⚠️  跳过 ${path}: HTTP ${res.status}`);
            return null;
          }
          return parseReferencePage(await res.text());
        } catch (error) {
          failed.push(path);
          console.warn(`\n⚠️  跳过 ${path}: ${error.name || 'Error'}`);
          return null;
        }
      }),
    );
    pages.push(...results.filter(Boolean));
  }
  if (failed.length > 0) {
    console.warn(`\n⚠️  ${failed.length} 个页面抓取失败，结果可能不完整: ${failed.join(', ')}`);
  }
  return pages;
}

const paths = await fetchReferencePaths();
console.log(`📄 共发现 ${paths.length} 个官方 API 参考页，抓取中...`);

const pages = await fetchAllPages(paths);
const dts = parseDts(readFileSync(dtsPath, 'utf-8'));

const missingByClass = {};
const extraByClass = {};
let missingTotal = 0;
let extraTotal = 0;

for (const { className, members } of pages) {
  const declared = dts[className];
  if (!declared) {
    missingByClass[className] = members;
    missingTotal += members.length;
    continue;
  }
  const missing = members.filter(m => !declared.has(m));
  if (missing.length > 0) {
    missingByClass[className] = missing;
    missingTotal += missing.length;
  }
}

for (const [className, members] of Object.entries(dts)) {
  const page = pages.find(p => p.className === className);
  if (!page) continue;
  const extra = [...members].filter(
    m => !page.members.includes(m) && m !== 'constructor' && !KNOWN_EXTRA.has(`${className}.${m}`),
  );
  if (extra.length > 0) {
    extraByClass[className] = extra;
    extraTotal += extra.length;
  }
}

if (missingTotal === 0 && extraTotal === 0) {
  console.log('✅ scriptable.d.ts 与官方文档对齐');
  process.exit(0);
}

if (missingTotal > 0) {
  console.log(`\n❌ 缺失成员（官方有、d.ts 无），共 ${missingTotal} 个:`);
  for (const [className, members] of Object.entries(missingByClass)) {
    console.log(`  ${className}: ${members.join(', ')}`);
  }
}
if (extraTotal > 0) {
  console.log(`\n⚠️  多余成员（d.ts 有、官方文档无），共 ${extraTotal} 个:`);
  console.log('     部分是官方文档不再单列但真机可用的 API，删除前请在真机确认:');
  for (const [className, members] of Object.entries(extraByClass)) {
    console.log(`  ${className}: ${members.join(', ')}`);
  }
}
if (missingTotal > 0 || extraTotal > 0) {
  process.exit(1);
}
