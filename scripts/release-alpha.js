#!/usr/bin/env node

/**
 * Alpha 预发布脚本
 * 在当前版本基础上生成 -alpha.N 递增版本号，创建 commit，打 tag，并推送到远端
 * prerelease tag 会在 CI 中发布到 npm 的 alpha dist-tag，不影响 latest
 * 用法: node scripts/release-alpha.js
 */

import { readFileSync, writeFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { execSync } from 'child_process';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const projectRoot = resolve(__dirname, '..');
const packageJsonPath = resolve(projectRoot, 'package.json');

/**
 * 获取当前基础版本号（去掉 prerelease 后缀）
 */
function getBaseVersion() {
  const packageJson = JSON.parse(readFileSync(packageJsonPath, 'utf-8'));
  return packageJson.version.split('-')[0];
}

/**
 * 计算 alpha 版本号，基于已有 tag 递增 N
 * 例如基础版本 0.1.26，已有 v0.1.26-alpha.0 tag，则返回 0.1.26-alpha.1
 * @param {string} baseVersion 基础版本号
 */
function calculateAlphaVersion(baseVersion) {
  let maxN = -1;
  try {
    const tags = execSync(`git tag -l "v${baseVersion}-alpha.*"`, {
      cwd: projectRoot,
      encoding: 'utf-8',
    })
      .trim()
      .split('\n')
      .filter(Boolean);

    for (const tag of tags) {
      const n = Number(tag.split('-alpha.')[1]);
      if (Number.isInteger(n) && n > maxN) {
        maxN = n;
      }
    }
  } catch (error) {
    console.error('❌ 查询 alpha tag 失败:', error.message);
    process.exit(1);
  }

  return `${baseVersion}-alpha.${maxN + 1}`;
}

/**
 * 更新 package.json 中的版本号
 * @param {string} newVersion 新版本号
 */
function updatePackageVersion(newVersion) {
  const packageJson = JSON.parse(readFileSync(packageJsonPath, 'utf-8'));
  packageJson.version = newVersion;
  writeFileSync(packageJsonPath, JSON.stringify(packageJson, null, 2) + '\n', 'utf-8');
}

/**
 * 检查工作区是否干净
 */
function checkWorkingDirectoryClean() {
  try {
    const status = execSync('git status --porcelain', {
      cwd: projectRoot,
      encoding: 'utf-8',
    });
    if (status.trim()) {
      console.error('❌ 工作区不干净，请先提交或暂存所有更改');
      console.error('   未提交的文件:');
      console.error(status);
      process.exit(1);
    }
  } catch (error) {
    console.error('❌ 检查工作区状态失败:', error.message);
    process.exit(1);
  }
}

/**
 * 创建版本 commit
 * @param {string} newVersion 新版本号
 */
function createVersionCommit(newVersion) {
  try {
    execSync('git add package.json', {
      cwd: projectRoot,
      stdio: 'inherit',
    });

    execSync(`git commit -m "chore: bump version to ${newVersion}"`, {
      cwd: projectRoot,
      stdio: 'inherit',
    });
  } catch (error) {
    console.error('❌ 创建 commit 失败:', error.message);
    process.exit(1);
  }
}

/**
 * 创建版本 tag
 * @param {string} version 版本号
 */
function createVersionTag(version) {
  const tagName = `v${version}`;
  try {
    // 检查 tag 是否已存在
    try {
      execSync(`git rev-parse -q --verify "refs/tags/${tagName}"`, {
        cwd: projectRoot,
        stdio: 'pipe',
      });
      console.error(`❌ Tag ${tagName} 已存在`);
      process.exit(1);
    } catch (error) {
      // Tag 不存在，继续创建
    }

    execSync(`git tag -a ${tagName} -m "Release ${tagName}"`, {
      cwd: projectRoot,
      stdio: 'inherit',
    });
    return tagName;
  } catch (error) {
    console.error('❌ 创建 tag 失败:', error.message);
    process.exit(1);
  }
}

/**
 * 推送到远端
 * @param {string} tagName tag 名称
 */
function pushToRemote(tagName) {
  try {
    // 获取当前分支名
    const branch = execSync('git symbolic-ref --short HEAD', {
      cwd: projectRoot,
      encoding: 'utf-8',
    }).trim();

    console.log(`🚀 推送 commit 到远端分支 ${branch}...`);
    execSync(`git push origin ${branch}`, {
      cwd: projectRoot,
      stdio: 'inherit',
    });

    console.log(`🚀 推送 tag ${tagName} 到远端...`);
    execSync(`git push origin ${tagName}`, {
      cwd: projectRoot,
      stdio: 'inherit',
    });
  } catch (error) {
    console.error('❌ 推送到远端失败:', error.message);
    console.error('💡 提示: 请检查网络连接和远端仓库权限');
    process.exit(1);
  }
}

/**
 * 主函数
 */
function main() {
  console.log('🚀 开始 alpha 预发布流程...\n');

  // 检查工作区是否干净
  console.log('🔍 检查工作区状态...');
  checkWorkingDirectoryClean();
  console.log('✅ 工作区干净\n');

  // 获取基础版本
  const baseVersion = getBaseVersion();
  console.log(`📦 基础版本: ${baseVersion}`);

  // 计算 alpha 版本
  const newVersion = calculateAlphaVersion(baseVersion);
  console.log(`📦 新版本: ${newVersion}\n`);

  // 更新 package.json
  console.log('📝 更新 package.json...');
  updatePackageVersion(newVersion);
  console.log('✅ package.json 已更新\n');

  // 创建 commit
  console.log('📝 创建版本 commit...');
  createVersionCommit(newVersion);
  console.log('✅ Commit 已创建\n');

  // 创建 tag
  console.log('🏷️  创建版本 tag...');
  const tagName = createVersionTag(newVersion);
  console.log(`✅ Tag ${tagName} 已创建\n`);

  // 推送到远端
  console.log('🚀 推送到远端...');
  pushToRemote(tagName);
  console.log('\n✅ Alpha 预发布完成！');
  console.log(`📦 版本: ${newVersion}`);
  console.log(`🏷️  Tag: ${tagName}`);
  console.log('💡 CI 将发布到 npm alpha dist-tag，不影响 latest');
}

// 执行主函数
main();
