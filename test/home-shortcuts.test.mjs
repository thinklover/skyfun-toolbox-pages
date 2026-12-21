/* 首頁「我的最愛」「最近使用」「我的待辦」皆已自測試站首頁移除（2026-12-20）
 * node --test test/home-shortcuts.test.mjs   （需要 jsdom：JSDOM_PATH 或 NODE_PATH） */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const WT = path.join(here, '..');
const require = createRequire(import.meta.url);
const { JSDOM } = require(process.env.JSDOM_PATH || 'jsdom');
const INDEX = fs.readFileSync(path.join(WT, 'index.html'), 'utf8');
/* 只解析 HTML 結構，不執行任何腳本 */
const doc = new JSDOM(INDEX).window.document;

test('首頁不再有 #home-shortcuts 與 #home-my-todos 容器', () => {
  assert.equal(doc.getElementById('home-shortcuts'), null);
  assert.equal(doc.getElementById('home-my-todos'), null);
  assert.equal(doc.querySelector('.home-shortcuts'), null);
  assert.doesNotMatch(INDEX, /id="home-shortcuts"/);
});

test('首頁不再載入 home-shortcuts.js／home-shortcuts.css，也不呼叫 HomeShortcuts', () => {
  assert.equal(doc.querySelector('script[src*="home-shortcuts"]'), null);
  assert.equal(doc.querySelector('link[href*="home-shortcuts"]'), null);
  assert.doesNotMatch(INDEX, /home-shortcuts\.(js|css)/);
  assert.doesNotMatch(INDEX, /HomeShortcuts/);
});

test('首頁文字不含「最近使用」「我的最愛」「我的待辦」', () => {
  for (const word of ['最近使用', '我的最愛', '我的待辦']) {
    assert.doesNotMatch(INDEX, new RegExp(word), 'index.html 仍含「' + word + '」');
  }
});

test('搜尋框下方直接銜接「常用外部系統 · 一鍵開啟」', () => {
  const search = doc.getElementById('home-search-wrap');
  const links = doc.getElementById('layout-header-links');
  assert.ok(search && links);
  assert.equal(search.nextElementSibling, links);
  assert.match(links.querySelector('.ext-links__heading').textContent, /常用外部系統 · 一鍵開啟/);
});
