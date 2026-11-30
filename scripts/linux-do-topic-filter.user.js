// ==UserScript==
// @name         LINUX DO 帖子过滤器
// @namespace    https://github.com/fanjindong/houmao
// @version      0.8.0
// @description  按标题、标签和类别过滤帖子，查看过滤记录并放行单帖
// @match        https://linux.do/*
// @run-at       document-start
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM.setValues
// @grant        GM.deleteValues
// @grant        GM_addValueChangeListener
// @grant        GM_listValues
// @grant        GM_deleteValue
// @grant        GM_registerMenuCommand
// @grant        unsafeWindow
// @updateURL    https://raw.githubusercontent.com/fanjindong/houmao/main/scripts/linux-do-topic-filter.user.js
// @downloadURL  https://raw.githubusercontent.com/fanjindong/houmao/main/scripts/linux-do-topic-filter.user.js
// ==/UserScript==

(function () {
  'use strict';

  const parseKeywords = (value) => {
    if (typeof value !== 'string') return [];

    const seen = new Set();
    return value.split(/[\r\n]+/).map((keyword) => keyword.trim()).filter((keyword) => {
      const normalized = keyword.toLowerCase();
      if (!normalized || seen.has(normalized)) return false;
      seen.add(normalized);
      return true;
    });
  };

  const matchingKeywords = (title, keywords) => {
    if (typeof title !== 'string' || !title.trim()) return [];
    const normalizedTitle = title.toLowerCase();
    return keywords.filter((keyword) => normalizedTitle.includes(keyword.toLowerCase()));
  };

  const matchingExactKeywords = (values, keywords) => {
    const normalizedValues = new Set(
      values.filter((value) => typeof value === 'string').map((value) => value.toLowerCase()),
    );
    return keywords.filter((keyword) => normalizedValues.has(keyword.toLowerCase()));
  };

  const matchingCategoryKeywords = (values, keywords) => {
    const normalizedValues = values
      .filter((value) => typeof value === 'string')
      .map((value) => value.toLowerCase());
    return keywords.filter((keyword) => {
      const normalizedKeyword = keyword.toLowerCase();
      return normalizedValues.some(
        (value) => value === normalizedKeyword || value.startsWith(`${normalizedKeyword},`),
      );
    });
  };

  const indexCategories = (categories, categoriesById) => {
    if (!Array.isArray(categories)) {
      return false;
    }
    let changed = false;
    for (const category of categories) {
      if (category?.id != null && typeof category.name === 'string') {
        const id = String(category.id);
        const previous = categoriesById.get(id);
        if (!previous || previous.name !== category.name || previous.parent_category_id !== category.parent_category_id) {
          changed = true;
        }
        categoriesById.set(id, category);
      }
    }
    return changed;
  };

  const indexPayloadCategories = (payload, categoriesById, onChange) => {
    let changed = false;
    for (const list of [payload?.categories, payload?.category_list?.categories, payload?.topic_list?.categories]) {
      if (indexCategories(list, categoriesById)) {
        changed = true;
      }
    }
    if (changed) {
      onChange?.();
    }
  };

  const categoryNames = (categoryId, categoriesById) => {
    const names = [];
    const seen = new Set();
    let category = categoriesById.get(String(categoryId));

    while (category && !seen.has(String(category.id))) {
      seen.add(String(category.id));
      if (typeof category.name === 'string' && category.name.trim()) names.unshift(category.name.trim());
      category = categoriesById.get(String(category.parent_category_id));
    }

    // 类别本身也可能有父类别，逐项匹配才能覆盖任意层级的名称。
    return names;
  };

  const tagNames = (topic) => Array.isArray(topic.tags)
    ? topic.tags.map((tag) => typeof tag === 'string' ? tag : tag?.name).filter((name) => typeof name === 'string')
    : [];

  const topicDetails = (topic, rules, categoriesById) => {
    const title = typeof topic?.title === 'string' ? topic.title.trim() : '';
    if (!title) return { topic, title, href: '', matches: [] };

    const tags = tagNames(topic);
    const categories = categoryNames(topic.category_id, categoriesById);
    const matches = rules.allowedTopicIds?.has(String(topic.id)) ? [] : [
      { label: '标题', keywords: matchingKeywords(title, rules.title || []) },
      { label: '标签', keywords: matchingExactKeywords(tags, rules.tag || []) },
      {
        label: '类别',
        keywords: matchingCategoryKeywords(categories, rules.category || []),
      },
    ].filter((match) => match.keywords.length);
    const href = topic.id == null
      ? ''
      : topic.slug
        ? `/t/${topic.slug}/${topic.id}`
        : `/t/${topic.id}`;
    return { topic, title, href, matches };
  };

  const categoryOptions = (categoriesById) => [...categoriesById.values()].map((category) => ({
    value: category.name.trim(),
    label: `${categoryNames(category.id, categoriesById).join(' › ')} · 包含子类别`,
  })).filter(({ value }) => value);

  const tagOptions = (topics) => {
    const tags = [...topics].flatMap((topic) => topic.tags);
    return parseKeywords(tags.join('\n')).map((value) => ({ value, label: value }));
  };

  const filterTopicPayload = (payload, rules, categoriesById, rememberTopics, onCategoryChange) => {
    if (!payload || typeof payload !== 'object') {
      return false;
    }
    indexPayloadCategories(payload, categoriesById, onCategoryChange);
    const topics = payload.topic_list?.topics;
    if (!Array.isArray(topics)) {
      return false;
    }

    const details = topics.map((topic) => topicDetails(topic, rules, categoriesById));
    if (details.some((entry) => entry.matches.length)) {
      payload.topic_list.topics = details.filter((entry) => !entry.matches.length).map((entry) => entry.topic);
    }
    rememberTopics?.(topics, details, payload.topic_list.more_topics_url);
    return true;
  };

  const filterPreloadedData = (source, rules, categoriesById, rememberTopics, onCategoryChange) => {
    const preloaded = JSON.parse(source);
    const entries = [];

    for (const [key, serialized] of Object.entries(preloaded)) {
      try {
        const payload = typeof serialized === 'string' ? JSON.parse(serialized) : serialized;
        entries.push({ key, payload, serialized: typeof serialized === 'string' });
        indexPayloadCategories(payload, categoriesById, onCategoryChange);
      } catch {}
    }

    let changed = false;
    for (const entry of entries) {
      const topics = entry.payload?.topic_list?.topics;
      filterTopicPayload(entry.payload, rules, categoriesById, rememberTopics, onCategoryChange);
      if (topics !== entry.payload?.topic_list?.topics) {
        changed = true;
        preloaded[entry.key] = entry.serialized ? JSON.stringify(entry.payload) : entry.payload;
      }
    }

    return changed ? JSON.stringify(preloaded) : source;
  };

  const listPageKey = (value, origin, keepPage = false) => {
    const url = new URL(value, origin);
    let pathname = url.pathname.replace(/\.json$/, '').replace(/\/$/, '') || '/latest';
    // 列表接口包含 /l/latest、分页参数，地址栏则可能只有类别或标签的路径。
    const list = pathname.match(/^\/(tag|c)\/(.+?)(?:\/l\/([^/]+))?$/);
    if (list) {
      const [, kind, path, order = 'latest'] = list;
      pathname = `/${kind}/${path.split('/').pop()}/${order}`;
    }
    if (!keepPage) {
      url.searchParams.delete('page');
    }
    url.searchParams.sort();
    return `${pathname}${url.searchParams.size ? `?${url.searchParams}` : ''}`;
  };

  if (typeof module === 'object' && module.exports) {
    module.exports = {
      filterPreloadedData,
      filterTopicPayload,
      indexCategories,
      listPageKey,
      matchingCategoryKeywords,
      matchingExactKeywords,
      matchingKeywords,
      parseKeywords,
      topicDetails,
    };
  }
  if (typeof document === 'undefined') return;

  const storageKeys = {
    title: 'keywords',
    tag: 'tagKeywords',
    category: 'categoryKeywords',
    allowed: 'allowedTopics',
    allowedTopicPrefix: 'allowedTopic:',
    rules: 'filterRules',
    ruleVersionPrefix: 'ruleVersion:',
    ruleChange: 'ruleChange',
  };
  const ruleKeys = ['title', 'category', 'tag'];
  const prefix = 'houmao-linux-do-topic-filter';
  const pageWindow = typeof unsafeWindow === 'undefined' ? window : unsafeWindow;
  const categoriesById = new Map();
  const pages = new Map();
  const paginationPageKeys = new Map();
  let categoryRevision = 0;
  let categoryCandidates;
  let savedPreviewMatches = new WeakMap();
  const onCategoryChange = () => {
    categoryRevision += 1;
    categoryCandidates = undefined;
    savedPreviewMatches = new WeakMap();
  };
  const storedAllowed = GM_getValue(storageKeys.allowed, []);
  const topicIdPattern = /^\d+$/;
  const legacyAllowedTopics = new Map((Array.isArray(storedAllowed) ? storedAllowed : [])
    .filter((topic) => topic && topicIdPattern.test(String(topic.id)) && typeof topic.title === 'string')
    .map((topic) => [String(topic.id), { id: String(topic.id), title: topic.title }]));
  const readAllowedTopics = () => {
    const topics = new Map(legacyAllowedTopics);
    for (const key of GM_listValues()) {
      if (!key.startsWith(storageKeys.allowedTopicPrefix)) {
        continue;
      }
      const id = key.slice(storageKeys.allowedTopicPrefix.length);
      if (!topicIdPattern.test(id)) {
        continue;
      }
      const title = GM_getValue(key);
      if (typeof title === 'string') {
        topics.set(id, { id, title });
      } else if (title === false) {
        topics.delete(id);
      }
    }
    return topics;
  };
  let allowedTopics = readAllowedTopics();
  const readRuleState = () => {
    const stored = GM_getValue(storageKeys.rules, null);
    const versions = Object.fromEntries(ruleKeys.map((key) => [key, new Map()]));
    const retired = [];
    for (const id of GM_listValues().filter((name) => name.startsWith(storageKeys.ruleVersionPrefix)).sort()) {
      const group = id.slice(storageKeys.ruleVersionPrefix.length).split(':')[0];
      if (!ruleKeys.includes(group)) {
        continue;
      }
      const value = GM_getValue(id, null);
      if (typeof value === 'string') {
        versions[group].set(id, value);
      } else if (value === null) {
        retired.push(id);
      }
    }
    const rules = {};
    for (const key of ruleKeys) {
      const previous = stored === null ? GM_getValue(storageKeys[key], '') : stored?.[key];
      rules[key] = parseKeywords(versions[key].size ? [...versions[key].values()].join('\n') : previous);
    }
    return { rules, versions, retired };
  };
  let filters = readRuleState().rules;
  let drawer;
  let statusButton;
  let continueButton;
  let savingAllowed = false;
  let savingRules = false;
  let view = 'records';
  let previousView = 'records';
  let draft;
  let draftBase;
  let locatedRule;
  let menuTrigger;
  const editors = new Map();

  const currentPage = () => listPageKey(
    `${pageWindow.location.pathname}${pageWindow.location.search}`, pageWindow.location.origin,
  );

  const pageData = () => pages.get(currentPage());
  let displayedPage = currentPage();
  const activeRules = () => ({ ...filters, allowedTopicIds: allowedTopics });

  const refreshAllowedTopics = () => {
    const next = readAllowedTopics();
    if (next.size === allowedTopics.size && [...next].every(([id, topic]) => topic.title === allowedTopics.get(id)?.title)) {
      return false;
    }
    for (const id of new Set([...allowedTopics.keys(), ...next.keys()])) {
      if (allowedTopics.has(id) === next.has(id)) {
        continue;
      }
      for (const data of pages.values()) {
        if (data.topics.has(id)) {
          data.needsRefresh = true;
        }
      }
    }
    allowedTopics = next;
    savedPreviewMatches = new WeakMap();
    return true;
  };

  const rememberTopics = (key, details, moreTopicsUrl, incremental) => {
    let data = pages.get(key);
    if (!data) {
      data = { topics: new Map(), filtered: new Map() };
      pages.set(key, data);
    }
    // 补帖只更新记录，不能用它的响应覆盖主列表的分页位置。
    if (!incremental) {
      const next = typeof moreTopicsUrl === 'string' && moreTopicsUrl;
      if (next) {
        paginationPageKeys.set(listPageKey(next, pageWindow.location.origin, true), key);
      }
      data.emptyNext = next && details.length && details.every((entry) => entry.matches.length) ? next : null;
      data.nextFailed = false;
    }
    for (const entry of details) {
      const topic = entry.topic;
      if (topic?.id == null) {
        continue;
      }
      const id = String(topic.id);
      const snapshot = { id: topic.id, title: topic.title, slug: topic.slug, category_id: topic.category_id, tags: tagNames(topic) };
      data.topics.set(id, snapshot);
      if (entry.matches.length) {
        data.filtered.set(id, { ...entry, topic: snapshot });
      } else {
        data.filtered.delete(id);
      }
    }
    data.tagCandidates = undefined;
  };

  const refreshAfterResponse = (key, batches, previousCategoryRevision, incremental = false) => {
    for (const { details, moreTopicsUrl } of batches) {
      rememberTopics(key, details, moreTopicsUrl, incremental);
    }
    if (batches.length && key === currentPage()) {
      renderStatus();
    } else if (previousCategoryRevision !== categoryRevision && drawer?.open && view === 'rules') {
      renderPreview();
    }
  };

  const statusText = () => {
    const data = pageData();
    return data
      ? `本页已读取 ${data.topics.size} 条，已过滤 ${data.filtered.size} 条`
      : '本页尚未取得帖子数据';
  };

  const style = document.createElement('style');
  style.textContent = `
    .${prefix}-drawer {
      --hm-text: var(--primary, #243044);
      --hm-muted: var(--primary-medium, #6c7788);
      --hm-surface: var(--secondary, #fff);
      --hm-line: var(--primary-low, #e5e9f0);
      --hm-accent: var(--tertiary, #3265b3);
      --hm-soft: var(--primary-very-low, #f6f8fb);
      position: fixed;
      inset: 0 0 0 auto;
      box-sizing: border-box;
      width: min(560px, 100vw);
      height: 100vh;
      height: 100dvh;
      max-width: 100vw;
      max-height: 100vh;
      max-height: 100dvh;
      margin: 0;
      padding: 0;
      overflow: hidden;
      border: 0;
      border-left: 1px solid var(--hm-line);
      border-radius: 0;
      color: var(--hm-text);
      background: var(--hm-surface);
      box-shadow: -12px 0 48px #0f172a1a;
      font: 14px/1.55 -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
      letter-spacing: normal;
    }
    .${prefix}-drawer::backdrop { background: #0f172a55; }
    .${prefix}-drawer *, .${prefix}-launcher { box-sizing: border-box; }
    .${prefix}-drawer [hidden] { display: none !important; }
    .${prefix}-shell { display: flex; flex-direction: column; height: 100%; }
    .${prefix}-header {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 20px 24px 12px;
      flex: 0 0 auto;
    }
    .${prefix}-header h2 { flex: 1; margin: 0; font-size: 19px; font-weight: 650; line-height: 1.5; }
    .${prefix}-drawer button { font: inherit; cursor: pointer; }
    .${prefix}-drawer button:disabled { opacity: .55; cursor: default; }
    .${prefix}-icon { width: 18px; height: 18px; flex: 0 0 auto; vertical-align: middle; }
    .${prefix}-icon-button {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 36px;
      height: 36px;
      padding: 8px;
      border: 0;
      border-radius: 7px;
      color: var(--hm-muted);
      background: transparent;
    }
    .${prefix}-icon-button:hover { color: var(--hm-text); background: var(--hm-soft); }
    .${prefix}-tabs {
      display: flex;
      gap: 24px;
      padding: 0 24px;
      border-bottom: 1px solid var(--hm-line);
      flex: 0 0 auto;
    }
    .${prefix}-tab {
      padding: 12px 0;
      border: 0;
      border-bottom: 2px solid transparent;
      background: transparent;
      color: var(--hm-muted);
    }
    .${prefix}-tab[aria-selected='true'] { color: var(--hm-accent); border-bottom-color: var(--hm-accent); font-weight: 600; }
    .${prefix}-content { flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain; padding: 20px 24px 24px; }
    .${prefix}-actual-status, .${prefix}-hint { margin: 0; font-size: 13px; color: var(--hm-muted); }
    .${prefix}-actual-status { margin-bottom: 16px; }
    .${prefix}-topic-list { list-style: none; margin: 0; padding: 0; }
    .${prefix}-topic-list li { position: relative; border-bottom: 1px solid var(--hm-line); padding: 16px 0; }
    .${prefix}-topic-heading { display: flex; align-items: flex-start; gap: 8px; }
    .${prefix}-topic-link { flex: 1; min-width: 0; color: var(--hm-text); text-decoration: none; font-size: 15px; font-weight: 550; overflow-wrap: anywhere; }
    .${prefix}-topic-link:hover { color: var(--hm-accent); }
    .${prefix}-topic-menu { flex: 0 0 auto; margin: -5px -6px -5px 0; }
    .${prefix}-match { display: block; margin-top: 5px; color: var(--hm-muted); font-size: 12px; overflow-wrap: anywhere; }
    .${prefix}-match-button { font: inherit; text-align: left; text-decoration: underline; text-underline-offset: 3px; margin-right: 8px; }
    .${prefix}-kept { flex: 0 0 auto; font-size: 12px; color: var(--hm-muted); padding-top: 2px; }
    .${prefix}-records-edit { margin-top: 24px; }
    .${prefix}-text-button { padding: 0; border: 0; background: transparent; color: var(--hm-accent); }
    .${prefix}-empty { display: flex; flex-direction: column; align-items: center; text-align: center; padding: 60px 8px; }
    .${prefix}-empty > .${prefix}-icon { width: 36px; height: 36px; margin-bottom: 16px; color: var(--hm-muted); stroke-width: 1.4; }
    .${prefix}-empty strong { font-size: 15px; font-weight: 550; }
    .${prefix}-empty p { margin: 8px 0 20px; max-width: 320px; color: var(--hm-muted); font-size: 13px; }
    .${prefix}-rule-group { margin-bottom: 16px; padding: 14px; border: 1px solid var(--hm-line); border-radius: 9px; }
    .${prefix}-rule-heading { display: flex; align-items: baseline; justify-content: space-between; flex-wrap: wrap; gap: 4px 12px; margin-bottom: 10px; }
    .${prefix}-rule-heading label { font-weight: 600; }
    .${prefix}-rule-heading span { color: var(--hm-muted); font-size: 12px; }
    .${prefix}-chips { display: flex; flex-wrap: wrap; gap: 6px; }
    .${prefix}-chips:not(:empty) { margin-bottom: 10px; }
    .${prefix}-chip { display: inline-flex; align-items: center; gap: 4px; max-width: 100%; padding: 3px 4px 3px 9px; background: var(--hm-soft); border: 1px solid var(--hm-line); border-radius: 6px; font-size: 13px; }
    .${prefix}-chip-label { overflow-wrap: anywhere; min-width: 0; }
    .${prefix}-chip-located { border-color: var(--hm-accent); outline: 2px solid var(--hm-accent); outline-offset: 2px; }
    .${prefix}-rule-location { margin: 10px 0 0; color: var(--hm-accent); font-size: 13px; }
    .${prefix}-pending-refresh { flex: 0 0 auto; margin: 12px 24px 0; padding: 10px 12px; border-radius: 6px; background: var(--hm-soft); font-size: 13px; }
    .${prefix}-pending-refresh p { margin: 0 0 6px; }
    .${prefix}-chip-remove { display: inline-flex; flex: 0 0 auto; align-items: center; justify-content: center; width: 24px; height: 24px; border: 0; border-radius: 4px; background: transparent; color: var(--hm-muted); }
    .${prefix}-chip-remove .${prefix}-icon { width: 13px; height: 13px; }
    .${prefix}-chip-remove:hover { background: var(--hm-line); color: var(--hm-text); }
    .${prefix}-input-row { display: flex; gap: 8px; }
    .${prefix}-drawer .${prefix}-input { flex: 1; min-width: 0; width: 100%; height: 36px; padding: 7px 10px; border: 1px solid var(--hm-line); border-radius: 6px; background: var(--hm-surface); color: var(--hm-text); font: inherit; font-size: 13px; }
    .${prefix}-drawer .${prefix}-input::placeholder { color: var(--hm-muted); opacity: .85; }
    .${prefix}-add { flex: 0 0 auto; padding: 0 11px; border: 0; border-radius: 6px; background: var(--hm-soft); color: var(--hm-muted); }
    .${prefix}-preview-section { margin-top: 24px; }
    .${prefix}-preview-heading { display: flex; justify-content: space-between; gap: 12px; align-items: baseline; }
    .${prefix}-preview-heading h3 { margin: 0; font-size: 14px; font-weight: 600; }
    .${prefix}-status { margin: 0; font-size: 12px; color: var(--hm-muted); }
    .${prefix}-preview-hint { margin-top: 8px; }
    .${prefix}-preview-section details { margin-top: 12px; }
    .${prefix}-preview-section summary { cursor: pointer; font-size: 13px; }
    .${prefix}-candidate-hint { margin-top: 7px; }
    .${prefix}-drawer .${prefix}-candidates { width: 100%; margin-top: 8px; }
    .${prefix}-preview li { padding: 12px 0; }
    .${prefix}-preview .${prefix}-topic-link { font-size: 13px; font-weight: 500; }
    .${prefix}-footer { flex: 0 0 auto; padding: 14px 24px max(16px, env(safe-area-inset-bottom)); border-top: 1px solid var(--hm-line); background: var(--hm-surface); }
    .${prefix}-save-row { display: flex; justify-content: flex-end; gap: 10px; align-items: center; }
    .${prefix}-save-row .${prefix}-hint { flex: 1; font-size: 12px; }
    .${prefix}-button { min-height: 36px; padding: 7px 15px; border: 1px solid var(--hm-line); border-radius: 6px; background: var(--hm-surface); color: var(--hm-text); white-space: nowrap; }
    .${prefix}-save-refresh { border-color: var(--hm-accent); background: var(--hm-accent); color: var(--hm-surface); }
    .${prefix}-error { margin: 0 0 12px; padding: 10px 12px; border-radius: 6px; font-size: 13px; background: var(--danger-low, #fff0f0); color: var(--danger, #be3030); }
    .${prefix}-notice { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 12px 16px; margin: 0 24px 20px; border-radius: 8px; background: #243044; color: #fff; font-size: 13px; }
    .${prefix}-notice .${prefix}-text-button { color: #9cc4ff; white-space: nowrap; }
    .${prefix}-menu {
      position: fixed; inset: auto; margin: 0; width: 208px; max-width: calc(100vw - 24px);
      padding: 5px; border: 1px solid var(--hm-line); border-radius: 9px;
      background: var(--hm-surface); color: var(--hm-text); box-shadow: 0 8px 30px #0f172a24;
    }
    .${prefix}-menu-item { display: flex; align-items: center; gap: 10px; width: 100%; padding: 10px; border: 0; border-radius: 5px; text-align: left; background: transparent; color: var(--hm-text); text-decoration: none; font: inherit; font-size: 13px; }
    .${prefix}-menu-item:hover, .${prefix}-menu-item:focus-visible { background: var(--hm-soft); }
    .${prefix}-drawer :is(button, input, a):focus-visible, .${prefix}-launcher:focus-visible { outline: 2px solid var(--hm-accent, #3265b3); outline-offset: 2px; }
    .${prefix}-launcher, .${prefix}-continue {
      display: inline-flex; align-items: center; justify-content: center; gap: 6px;
      min-height: 34px; padding: 6px 11px; margin-right: 8px; border: 1px solid var(--primary-low-mid, #dbe3ee);
      border-radius: 6px; background: var(--secondary, #fff); color: var(--tertiary, #3265b3);
      font: inherit; font-size: 14px; white-space: nowrap; cursor: pointer;
    }
    .${prefix}-continue[aria-disabled="true"] { cursor: progress; opacity: .65; }
    @media (max-width: 600px) {
      .${prefix}-drawer { width: 100vw; border: 0; }
      .${prefix}-header { padding: max(12px, env(safe-area-inset-top)) 16px 8px; }
      .${prefix}-tabs { gap: 0; padding: 0 16px; }
      .${prefix}-tab { flex: 1; min-height: 44px; }
      .${prefix}-content { padding: 20px 16px; }
      .${prefix}-footer { padding: 12px 16px max(16px, env(safe-area-inset-bottom)); }
      .${prefix}-save-row { flex-wrap: wrap; }
      .${prefix}-save-row .${prefix}-hint { flex-basis: 100%; }
      .${prefix}-button, .${prefix}-input, .${prefix}-icon-button { min-height: 44px; }
      .${prefix}-icon-button { width: 44px; }
      .${prefix}-drawer .${prefix}-input { font-size: 16px; }
      .${prefix}-notice { margin: 0 16px 16px; }
      .${prefix}-pending-refresh { margin: 12px 16px 0; }
      .${prefix}-menu-item { min-height: 44px; }
      .${prefix}-chip-remove { width: 30px; height: 30px; }
    }
  `;
  document.documentElement.append(style);

  const icon = (name) => {
    const paths = {
      filter: '<path d="M4 5h16l-6 7v6l-4 2v-8z"/>',
      close: '<path d="m6 6 12 12M6 18 18 6"/>',
      back: '<path d="m14 6-6 6 6 6"/>',
      more: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
      file: '<path d="M7 3h7l4 4v14H6V3zM14 3v5h4M9 12h6M9 16h6"/>',
    };
    return `<svg class="${prefix}-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name]}</svg>`;
  };
  const control = (name) => drawer.querySelector(`.${prefix}-${name}`);
  const busy = () => savingRules || savingAllowed;

  const closeMenu = () => {
    const menu = control('menu');
    const trigger = menuTrigger;
    if (menu.matches(':popover-open')) {
      menu.hidePopover();
    }
    trigger?.setAttribute('aria-expanded', 'false');
    menuTrigger = undefined;
    menu.replaceChildren();
    return trigger;
  };

  const closeMenuForUpdate = () => {
    if (drawer?.open && control('menu').matches(':popover-open')) {
      closeMenu();
      control(view === 'retained' ? 'back' : `${view}-tab`).focus();
    }
  };

  const openMenu = (trigger, items) => {
    const menu = control('menu');
    closeMenu();
    menuTrigger = trigger;
    menu.replaceChildren();
    for (const { label, href, action, disabled = false } of items) {
      const item = document.createElement(href ? 'a' : 'button');
      item.className = `${prefix}-menu-item`;
      item.textContent = label;
      item.setAttribute('role', 'menuitem');
      if (href) {
        item.href = href;
        item.target = '_blank';
        item.rel = 'noopener noreferrer';
      } else {
        item.type = 'button';
        item.disabled = disabled;
      }
      item.addEventListener('click', () => {
        closeMenu();
        return action?.();
      });
      menu.append(item);
    }
    trigger.setAttribute('aria-expanded', 'true');
    menu.showPopover();
    const anchor = trigger.getBoundingClientRect();
    const bounds = menu.getBoundingClientRect();
    menu.style.left = `${Math.max(12, Math.min(anchor.right - bounds.width, pageWindow.innerWidth - bounds.width - 12))}px`;
    menu.style.top = `${Math.max(12, anchor.bottom + bounds.height + 6 > pageWindow.innerHeight ? anchor.top - bounds.height - 6 : anchor.bottom + 6)}px`;
    menu.querySelector('.' + prefix + '-menu-item:not(:disabled)')?.focus();
  };

  const topicItem = ({ href, title, matches = [], topic }, actions = false, retained = false) => {
    const item = document.createElement('li');
    const heading = document.createElement('div');
    heading.className = `${prefix}-topic-heading`;
    const link = document.createElement('a');
    link.className = `${prefix}-topic-link`;
    link.href = href;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = title;
    heading.append(link);
    const allowed = topic && allowedTopics.has(String(topic.id));
    if (allowed) {
      const state = document.createElement('span');
      state.className = `${prefix}-kept`;
      state.textContent = '已保留';
      heading.append(state);
    }
    if (actions) {
      const more = document.createElement('button');
      more.type = 'button';
      more.className = `${prefix}-icon-button ${prefix}-topic-menu`;
      more.innerHTML = icon('more');
      more.setAttribute('aria-label', `更多操作：${title}`);
      more.setAttribute('aria-haspopup', 'menu');
      more.setAttribute('aria-expanded', 'false');
      more.disabled = busy();
      more.addEventListener('click', () => openMenu(more, [
        { label: '打开帖子', href },
        {
          label: retained ? '取消保留' : allowed ? '已保留此帖' : '始终保留此帖',
          disabled: !retained && allowed,
          action: () => changeAllowedTopic(topic, !retained),
        },
      ]));
      heading.append(more);
    }
    item.append(heading);
    if (matches.length || retained) {
      const match = document.createElement('span');
      match.className = `${prefix}-match`;
      if (retained) match.textContent = '始终保留';
      else if (actions) {
        for (const { label, keywords } of matches) {
          const key = { 标题: 'title', 标签: 'tag', 类别: 'category' }[label];
          for (const keyword of keywords) {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = `${prefix}-text-button ${prefix}-match-button`;
            button.textContent = label === '标题' ? `标题包含「${keyword}」` : `${label}：${keyword}`;
            button.setAttribute('aria-label', `定位${label}规则：${keyword}`);
            button.disabled = busy();
            button.addEventListener('click', () => locateRule(key, keyword));
            match.append(button);
          }
        }
      } else match.textContent = matches.map(({ label, keywords }) =>
        label === '标题' ? `标题包含「${keywords.join('、')}」` : `${label}：${keywords.join('、')}`,
      ).join('；');
      item.append(match);
    }
    return item;
  };

  const showNotice = (message, refresh = false) => {
    control('notice-text').textContent = message;
    control('notice-refresh').hidden = !refresh;
    control('notice').hidden = false;
  };

  const renderRecords = () => {
    const data = pageData();
    control('actual-status').textContent = statusText();
    const fragment = document.createDocumentFragment();
    for (const details of data?.filtered.values() || []) fragment.append(topicItem(details, true));
    control('actual-list').replaceChildren(fragment);
    control('records-empty').hidden = !!data?.filtered.size;
    control('empty-title').textContent = data ? '这一页没有命中规则' : '本页尚未取得帖子数据';
    control('empty-hint').textContent = data ? '后续加载的帖子会继续检查' : '浏览帖子列表后，可在这里查看过滤记录';
    control('empty-settings').textContent = data ? '调整规则' : '设置规则';
    control('records-edit').hidden = !data?.filtered.size;
  };

  const renderRetained = () => {
    const fragment = document.createDocumentFragment();
    for (const topic of allowedTopics.values()) {
      fragment.append(topicItem({ title: topic.title, href: `/t/${topic.id}`, topic }, true, true));
    }
    control('retained-list').replaceChildren(fragment);
    control('retained-empty').hidden = allowedTopics.size > 0;
  };

  const draftKeywords = () => Object.fromEntries([...editors].map(([key, editor]) => [key,
    parseKeywords([...draft[key], editor.input.value].join('\n')),
  ]));

  const updatePreviewList = (list, entries) => {
    const details = list.parentNode;
    const render = () => {
      const fragment = document.createDocumentFragment();
      if (details.open) {
        for (const entry of entries) {
          fragment.append(topicItem(entry));
        }
      }
      list.replaceChildren(fragment);
    };
    details.ontoggle = render;
    if (details.open) {
      render();
    }
  };

  const renderPreview = () => {
    const data = pageData();
    const savedRules = activeRules();
    const rules = { ...savedRules, ...draftKeywords() };
    const matches = [];
    const added = [];
    const restored = [];
    for (const topic of data?.topics.values() || []) {
      // 每次收到同 ID 的新数据都会生成新快照，旧帖的基线可继续复用。
      if (!savedPreviewMatches.has(topic)) {
        const saved = topicDetails(topic, savedRules, categoriesById);
        savedPreviewMatches.set(topic, saved.matches.length ? saved : null);
      }
      const before = savedPreviewMatches.get(topic);
      const after = topicDetails(topic, rules, categoriesById);
      if (after.matches.length) {
        matches.push(after);
        if (!before) {
          added.push(after);
        }
      } else if (before) {
        restored.push(before);
      }
    }
    control('status').textContent = data ? `预计过滤 ${matches.length} 条` : '尚无帖子数据';
    const hasRules = ruleKeys.some((key) => rules[key].length);
    const hint = !hasRules ? '添加规则后查看命中结果' : !data ? '浏览帖子列表后，可预览命中结果' : !matches.length ? '当前已读取的帖子均未命中草稿规则' : '';
    control('preview-hint').textContent = hint;
    control('preview-hint').hidden = !hint;
    updatePreviewList(control('preview'), matches);
    control('changes').hidden = !data;
    for (const [name, entries, label] of [['added', added, '新增过滤'], ['restored', restored, '将恢复显示']]) {
      control(`${name}-summary`).textContent = `${label} ${entries.length} 条`;
      updatePreviewList(control(`${name}-list`), entries);
    }
    for (const key of ['category', 'tag']) {
      const editor = editors.get(key);
      const candidates = key === 'category'
        ? (categoryCandidates ??= categoryOptions(categoriesById))
        : data && (data.tagCandidates ??= tagOptions(data.topics.values()));
      const query = editor.input.value.trim().toLowerCase();
      const previous = editor.candidateState;
      if (previous && previous.candidates === candidates && previous.selected === draft[key] && previous.query === query) {
        continue;
      }
      editor.candidateState = { candidates, selected: draft[key], query };
      const selected = new Set(draft[key].map((value) => value.toLowerCase()));
      const options = document.createDocumentFragment();
      const placeholder = document.createElement('option');
      placeholder.value = '';
      placeholder.textContent = '选择候选以添加';
      options.append(placeholder);
      let count = 0;
      for (const { value, label } of candidates || []) {
        if (selected.has(value.toLowerCase())) continue;
        if (query && !label.toLowerCase().includes(query)) continue;
        const option = document.createElement('option');
        option.value = value;
        option.textContent = label;
        options.append(option);
        count += 1;
      }
      if (!count) placeholder.textContent = '暂无匹配候选，可输入完整名称';
      editor.candidates.replaceChildren(options);
      editor.candidates.value = '';
      editor.candidates.disabled = savingRules || !count;
    }
  };

  const renderChips = (key) => {
    const editor = editors.get(key);
    const fragment = document.createDocumentFragment();
    for (const keyword of draft[key]) {
      const chip = document.createElement('span');
      chip.className = `${prefix}-chip`;
      chip.tabIndex = -1;
      if (locatedRule?.key === key && locatedRule.keyword.toLowerCase() === keyword.toLowerCase()) {
        chip.className += ` ${prefix}-chip-located`;
      }
      const label = document.createElement('span');
      label.className = `${prefix}-chip-label`;
      label.textContent = keyword;
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = `${prefix}-chip-remove`;
      remove.innerHTML = icon('close');
      remove.setAttribute('aria-label', `移除${editor.label}：${keyword}`);
      remove.disabled = savingRules;
      remove.addEventListener('click', () => {
        draft[key] = draft[key].filter((value) => value !== keyword);
        renderChips(key);
        renderPreview();
        editor.input.focus();
      });
      chip.append(label, remove);
      fragment.append(chip);
    }
    editor.chips.replaceChildren(fragment);
    editor.location.hidden = locatedRule?.key !== key;
    if (!editor.location.hidden) {
      const exists = draft[key].some((keyword) => keyword.toLowerCase() === locatedRule.keyword.toLowerCase());
      editor.location.textContent = exists
        ? `已定位「${locatedRule.keyword}」，可移除后添加新词条，并查看下方变化预览。`
        : `「${locatedRule.keyword}」已不在当前草稿中；过滤记录保留处理当时的原因。`;
    }
    editor.input.disabled = editor.add.disabled = savingRules;
    editor.resolve.disabled = savingRules || editor.confirmedVersion === editor.versionSignature;
    if (editor.candidates) {
      editor.candidates.disabled = savingRules || editor.candidates.children.length <= 1;
    }
  };

  const locateRule = (key, keyword) => {
    if (busy()) return;
    locatedRule = { key, keyword };
    for (const editorKey of editors.keys()) renderChips(editorKey);
    selectView('rules');
    const editor = editors.get(key);
    const target = editor.chips.querySelector(`.${prefix}-chip-located`) || editor.input;
    target.focus();
    target.scrollIntoView({ block: 'nearest' });
  };

  const commitInput = (key, text = editors.get(key).input.value) => {
    const editor = editors.get(key);
    draft[key] = parseKeywords([...draft[key], text].join('\n'));
    editor.input.value = '';
    renderChips(key);
    renderPreview();
  };

  const renderStatus = () => {
    renderContinue();
    const pending = !!pageData()?.needsRefresh;
    if (statusButton) {
      const label = (pageData() ? `过滤 ${pageData().filtered.size}` : '过滤') + (pending ? ' · 待刷新' : '');
      const count = statusButton.querySelector(`.${prefix}-launcher-label`);
      if (count.textContent !== label) count.textContent = label;
      statusButton.title = statusText() + (pending ? '，当前列表待刷新' : '');
      statusButton.setAttribute('aria-label', `${statusButton.title}，打开帖子过滤器`);
    }
    if (!drawer?.open) return;
    control('pending-refresh').hidden = !pending;
    control('refresh-list').disabled = busy();
    if (view === 'records') renderRecords();
    if (view === 'rules') renderPreview();
    if (view === 'retained') renderRetained();
    if (menuTrigger && !menuTrigger.isConnected) {
      closeMenuForUpdate();
    }
  };

  const onRouteChange = () => {
    const key = currentPage();
    if (key !== displayedPage) {
      displayedPage = key;
      closeMenuForUpdate();
      renderStatus();
    }
  };

  const selectView = (next) => {
    closeMenu();
    if (next === 'retained' && view !== 'retained') previousView = view;
    view = next;
    for (const name of ['records', 'rules', 'retained']) control(`${name}-panel`).hidden = name !== view;
    for (const name of ['records', 'rules']) {
      control(`${name}-tab`).setAttribute('aria-selected', String(name === view));
      control(`${name}-tab`).tabIndex = name === view ? 0 : -1;
    }
    control('heading').textContent = view === 'retained' ? '保留清单' : '帖子过滤';
    control('back').hidden = view !== 'retained';
    control('tabs').hidden = view === 'retained';
    control('header-menu').hidden = view === 'retained';
    control('footer').hidden = view !== 'rules';
    control('content').scrollTop = 0;
    renderStatus();
  };

  const changeAllowedTopic = async (topic, allow) => {
    if (busy()) {
      return;
    }
    savingAllowed = true;
    control('action-error').hidden = true;
    const id = String(topic.id);
    const key = storageKeys.allowedTopicPrefix + id;
    renderStatus();
    try {
      if (allow) {
        await GM_setValue(key, topic.title);
      } else if (legacyAllowedTopics.has(id)) {
        // 旧清单保留原样，撤销标记阻止旧条目在刷新后重新出现。
        await GM_setValue(key, false);
      } else {
        await GM_deleteValue(key);
      }
      refreshAllowedTopics();
      showNotice(allow ? '已保留此帖，刷新后生效' : '已取消保留，刷新后生效', true);
    } catch {
      control('action-error').textContent = '保存失败，请重试。原有保留设置仍然有效。';
      control('action-error').hidden = false;
    } finally {
      savingAllowed = false;
      renderStatus();
    }
  };

  const sameKeywords = (left, right) => left.length === right.length && left.every((word, i) => word === right[i]);

  const applySavedRules = (next) => {
    if (ruleKeys.every((key) => sameKeywords(filters[key], next[key]))) {
      return false;
    }
    const changed = ruleKeys.some((key) => {
      const saved = new Set(filters[key].map((word) => word.toLowerCase()));
      return saved.size !== next[key].length || next[key].some((word) => !saved.has(word.toLowerCase()));
    });
    if (changed) {
      for (const data of pages.values()) {
        if (data.topics.size) {
          data.needsRefresh = true;
        }
      }
    }
    filters = next;
    savedPreviewMatches = new WeakMap();
    return true;
  };

  const showRuleVersions = (state) => {
    for (const [key, editor] of editors) {
      const versions = state.versions[key];
      const choices = [...new Set(versions.values())];
      const signature = choices.length > 1 ? [...versions.keys()].join('\n') : '';
      if (editor.versionSignature !== signature) {
        editor.versionSignature = signature;
        editor.confirmedVersion = undefined;
        editor.versionBox.hidden = !signature;
        editor.versionText.textContent = signature
          ? `多个页面分别保存了${choices.map((value) => value ? `「${value.split('\n').join('、')}」` : '空词条').join(' 和 ')}。当前按合并后的词条过滤。` : '';
        editor.resolve.textContent = '采用本组草稿';
      }
      editor.resolve.disabled = savingRules || editor.confirmedVersion === signature;
    }
  };

  const refreshSavedRules = () => {
    const state = readRuleState();
    const latest = state.rules;
    const changed = applySavedRules(latest);
    if (draft && !savingRules) {
      showRuleVersions(state);
      for (const [key, editor] of editors) {
        if (!editor.versionSignature && !editor.input.value && sameKeywords(draft[key], draftBase[key]) && !sameKeywords(draft[key], latest[key])) {
          draftBase[key] = latest[key];
          draft[key] = latest[key];
          renderChips(key);
        }
      }
    }
    return changed;
  };

  const persistDraft = (next) => navigator.locks.request(`${prefix}-rules`, { ifAvailable: true }, async (lock) => {
    if (!lock) {
      return '另一个标签页正在保存规则。草稿已保留，请稍后再保存。';
    }
    const state = readRuleState();
    const latest = state.rules;
    applySavedRules(latest);
    showRuleVersions(state);
    const merged = { ...next };
    const conflicts = [];
    const updates = {};
    const obsolete = [...state.retired];
    const revision = crypto.randomUUID();
    for (const key of ruleKeys) {
      const editor = editors.get(key);
      const resolving = editor.versionSignature && editor.confirmedVersion === editor.versionSignature;
      if (sameKeywords(next[key], draftBase[key]) && !resolving) {
        if (!editor.versionSignature) {
          merged[key] = latest[key];
        }
        continue;
      }
      if (editor.versionSignature && !resolving) {
        return `请先核对${editor.label}的并行版本，选择“采用本组草稿”后再保存。`;
      }
      if (!resolving && sameKeywords(next[key], latest[key])) {
        continue;
      }
      if (!resolving && !sameKeywords(latest[key], draftBase[key]) && !sameKeywords(latest[key], next[key])) {
        const remote = latest[key].length ? `其他页已保存「${latest[key].join('、')}」` : '其他页已清空';
        conflicts.push(`${editor.label}（${remote}）`);
      }
      // 只替换实际编辑且本页已经见过的版本。延迟送达的并行写入拥有独立键。
      for (const id of state.versions[key].keys()) {
        updates[id] = null;
        obsolete.push(id);
      }
      updates[`${storageKeys.ruleVersionPrefix}${key}:${revision}`] = next[key].join('\n');
    }
    if (conflicts.length) {
      draft = merged;
      draftBase = { ...latest };
      return `${conflicts.join('，')}有冲突。草稿已保留，核对后再次保存将采用本页词条。`;
    }
    if (Object.keys(updates).length) {
      updates[storageKeys.ruleChange] = revision;
      await GM.setValues(updates);
      // 已淘汰版本在同批写入时已清空，删除空标记失败不影响新规则生效。
      if (obsolete.length) {
        try {
          await GM.deleteValues(obsolete);
        } catch (error) {
          console.warn('帖子过滤规则已保存，旧版本标记将在下次保存时清理。', error);
        }
      }
    } else if (ruleKeys.some((key) => editors.get(key).versionSignature)) {
      return '还有同组并行保存的版本。核对词条，选择“采用本组草稿”后再保存。';
    }
    const committed = readRuleState();
    applySavedRules(committed.rules);
    showRuleVersions(committed);
    draft = { ...merged };
    draftBase = { ...merged };
    return '';
  });

  const saveSettings = async (refresh) => {
    if (busy()) {
      return;
    }
    const next = draftKeywords();
    savingRules = true;
    control('rules-error').hidden = true;
    control('save').disabled = control('save-refresh').disabled = control('close').disabled = control('refresh-list').disabled = true;
    for (const [key, editor] of editors) {
      draft[key] = next[key];
      editor.input.value = '';
      renderChips(key);
    }
    try {
      const conflict = await persistDraft(next);
      if (conflict) {
        control('rules-error').textContent = conflict;
        control('rules-error').hidden = false;
        return;
      }
      if (refresh) {
        pageWindow.location.reload();
      } else {
        showNotice('已保存，将用于后续加载');
      }
    } catch {
      control('rules-error').textContent = '保存失败，请重试。输入的规则已保留。';
      control('rules-error').hidden = false;
    } finally {
      savingRules = false;
      control('save').disabled = control('save-refresh').disabled = control('close').disabled = false;
      for (const key of editors.keys()) {
        renderChips(key);
      }
      showRuleVersions(readRuleState());
      renderStatus();
    }
  };

  const createDrawer = () => {
    const element = document.createElement('dialog');
    element.className = `${prefix}-drawer`;
    element.setAttribute('aria-labelledby', `${prefix}-heading`);
    element.innerHTML = `
      <div class="${prefix}-shell">
        <header class="${prefix}-header">
          <button type="button" class="${prefix}-icon-button ${prefix}-back" aria-label="返回" hidden>${icon('back')}</button>
          <h2 id="${prefix}-heading" class="${prefix}-heading">帖子过滤</h2>
          <button type="button" class="${prefix}-icon-button ${prefix}-header-menu" aria-label="更多设置" aria-haspopup="menu" aria-expanded="false">${icon('more')}</button>
          <button type="button" class="${prefix}-icon-button ${prefix}-close" aria-label="关闭">${icon('close')}</button>
        </header>
        <nav class="${prefix}-tabs" role="tablist" aria-label="帖子过滤">
          <button type="button" id="${prefix}-records-tab" class="${prefix}-tab ${prefix}-records-tab" role="tab" aria-selected="true" aria-controls="${prefix}-records-panel">过滤记录</button>
          <button type="button" id="${prefix}-rules-tab" class="${prefix}-tab ${prefix}-rules-tab" role="tab" aria-selected="false" aria-controls="${prefix}-rules-panel" tabindex="-1">规则设置</button>
        </nav>
        <div class="${prefix}-pending-refresh" role="status" hidden>
          <p>当前列表尚未按最新设置刷新。后续加载采用最新设置，过滤记录保留各帖处理时的结果。</p>
          <button type="button" class="${prefix}-text-button ${prefix}-refresh-list">刷新当前列表</button>
        </div>
        <div class="${prefix}-content">
          <p class="${prefix}-error ${prefix}-action-error" role="alert" hidden></p>
          <section id="${prefix}-records-panel" class="${prefix}-records-panel" role="tabpanel" aria-labelledby="${prefix}-records-tab">
            <p class="${prefix}-actual-status" aria-live="polite"></p>
            <ul class="${prefix}-topic-list ${prefix}-actual-list" aria-label="实际过滤的帖子"></ul>
            <div class="${prefix}-empty ${prefix}-records-empty">
              ${icon('filter')}<strong class="${prefix}-empty-title"></strong><p class="${prefix}-empty-hint"></p>
              <button type="button" class="${prefix}-button ${prefix}-empty-settings">设置规则</button>
            </div>
            <button type="button" class="${prefix}-text-button ${prefix}-records-edit">编辑过滤规则</button>
          </section>
          <section id="${prefix}-rules-panel" class="${prefix}-rules-panel" role="tabpanel" aria-labelledby="${prefix}-rules-tab" hidden>
            <div class="${prefix}-editors"></div>
            <section class="${prefix}-preview-section" aria-label="草稿预览">
              <div class="${prefix}-preview-heading"><h3>草稿预览</h3><p class="${prefix}-status" aria-live="polite"></p></div>
              <p class="${prefix}-hint ${prefix}-preview-hint"></p>
              <div class="${prefix}-changes" hidden>
                <p class="${prefix}-hint">与已保存规则比较，仅计算本页已读取的帖子；刷新后应用到当前列表。恢复项展示原命中原因。</p>
                <details><summary class="${prefix}-added-summary"></summary><ul class="${prefix}-topic-list ${prefix}-added-list" aria-label="新增过滤的帖子"></ul></details>
                <details><summary class="${prefix}-restored-summary"></summary><ul class="${prefix}-topic-list ${prefix}-restored-list" aria-label="将恢复显示的帖子"></ul></details>
              </div>
              <details><summary>全部预计过滤的帖子</summary><ul class="${prefix}-topic-list ${prefix}-preview" aria-label="草稿预计过滤的帖子"></ul></details>
            </section>
          </section>
          <section class="${prefix}-retained-panel" aria-label="保留清单" hidden>
            <p class="${prefix}-hint">这些帖子优先于过滤规则显示</p>
            <ul class="${prefix}-topic-list ${prefix}-retained-list" aria-label="始终保留的帖子"></ul>
            <div class="${prefix}-empty ${prefix}-retained-empty">${icon('file')}<strong>还没有保留的帖子</strong><p>可从过滤记录的更多菜单中添加</p></div>
          </section>
        </div>
        <div class="${prefix}-notice" role="status" hidden><span class="${prefix}-notice-text"></span><button type="button" class="${prefix}-text-button ${prefix}-notice-refresh">刷新</button></div>
        <footer class="${prefix}-footer" hidden>
          <p class="${prefix}-error ${prefix}-rules-error" role="alert" hidden></p>
          <div class="${prefix}-save-row"><p class="${prefix}-hint">保存用于后续加载<br>刷新应用到当前列表</p><button type="button" class="${prefix}-button ${prefix}-save">保存</button><button type="button" class="${prefix}-button ${prefix}-save-refresh">保存并刷新</button></div>
        </footer>
        <div class="${prefix}-menu" popover="auto" role="menu" aria-label="更多操作"></div>
      </div>`;
    (document.body || document.documentElement).append(element);
    return element;
  };

  const initializeDrawer = () => {
    drawer = createDrawer();
    for (const [key, label, hint] of [
      ['title', '标题关键词', '包含任意关键词'],
      ['category', '类别', '包含子类别'],
      ['tag', '标签', '完整名称匹配'],
    ]) {
      const group = document.createElement('section');
      group.className = `${prefix}-rule-group`;
      group.innerHTML = `<div class="${prefix}-rule-heading"><label for="${prefix}-${key}-input">${label}</label><span>${hint}</span></div>`;
      const chips = document.createElement('div');
      chips.className = `${prefix}-chips ${prefix}-${key}-chips`;
      const row = document.createElement('div');
      row.className = `${prefix}-input-row`;
      const input = document.createElement('input');
      input.type = 'text';
      input.id = `${prefix}-${key}-input`;
      input.className = `${prefix}-input ${prefix}-${key}-input`;
      input.placeholder = '输入后回车添加';
      input.autocomplete = 'off';
      const add = document.createElement('button');
      add.type = 'button';
      add.className = `${prefix}-add ${prefix}-${key}-add`;
      add.textContent = '添加';
      add.setAttribute('aria-label', `添加${label}`);
      const location = document.createElement('p');
      location.className = `${prefix}-rule-location ${prefix}-${key}-location`;
      location.setAttribute('role', 'status');
      location.hidden = true;
      const versionBox = document.createElement('div');
      const versionText = document.createElement('p');
      versionText.setAttribute('role', 'status');
      const resolve = document.createElement('button');
      resolve.type = 'button';
      resolve.className = `${prefix}-button ${prefix}-${key}-resolve`;
      versionBox.hidden = true;
      versionBox.append(versionText, resolve);
      const editor = { input, chips, add, label, location, versionBox, versionText, resolve };
      editors.set(key, editor);
      resolve.addEventListener('click', () => {
        editor.confirmedVersion = editor.versionSignature;
        resolve.textContent = '已选择本组草稿，保存后生效';
        resolve.disabled = true;
      });
      input.addEventListener('input', renderPreview);
      input.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' && !event.isComposing && event.keyCode !== 229) {
          event.preventDefault();
          commitInput(key);
        }
      });
      input.addEventListener('paste', (event) => {
        const text = event.clipboardData.getData('text');
        if (!/[\r\n]/.test(text)) {
          return;
        }
        event.preventDefault();
        commitInput(key, input.value.slice(0, input.selectionStart) + text + input.value.slice(input.selectionEnd));
      });
      add.addEventListener('click', () => { commitInput(key); input.focus(); });
      row.append(input, add);
      group.append(chips, row, location, versionBox);
      if (key !== 'title') {
        const candidates = document.createElement('select');
        candidates.className = `${prefix}-input ${prefix}-candidates ${prefix}-${key}-candidates`;
        candidates.setAttribute('aria-label', `${label}候选`);
        input.placeholder = '输入以查找候选，或回车添加';
        editors.get(key).candidates = candidates;
        candidates.addEventListener('change', () => {
          if (!candidates.value) return;
          input.value = candidates.value;
          commitInput(key);
          input.focus();
        });
        const sourceHint = document.createElement('p');
        sourceHint.className = `${prefix}-hint ${prefix}-candidate-hint`;
        sourceHint.textContent = key === 'category'
          ? '候选来自已取得的类别，显示父子关系；同名类别按名称一并匹配。'
          : '候选来自本页已读取帖子的标签，也可输入其他完整名称。';
        group.append(candidates, sourceHint);
      }
      control('editors').append(group);
    }
    for (const name of ['records', 'rules']) {
      control(`${name}-tab`).addEventListener('click', () => selectView(name));
      control(`${name}-tab`).addEventListener('keydown', (event) => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        const next = event.key === 'Home' ? 'records' : event.key === 'End' ? 'rules' : name === 'records' ? 'rules' : 'records';
        selectView(next);
        control(`${next}-tab`).focus();
      });
    }
    for (const name of ['records-edit', 'empty-settings']) control(name).addEventListener('click', () => { selectView('rules'); control('rules-tab').focus(); });
    control('back').addEventListener('click', () => { selectView(previousView); control(`${previousView}-tab`).focus(); });
    control('header-menu').addEventListener('click', () => openMenu(control('header-menu'), [
      { label: '保留清单', action: () => { selectView('retained'); control('back').focus(); } },
    ]));
    control('close').addEventListener('click', () => { if (!busy()) drawer.close(); });
    drawer.addEventListener('cancel', (event) => { if (busy()) event.preventDefault(); });
    drawer.addEventListener('close', () => {
      closeMenu();
      draft = undefined;
      draftBase = undefined;
    });
    drawer.addEventListener('click', (event) => { if (event.target === drawer && !busy()) drawer.close(); });
    control('notice-refresh').addEventListener('click', () => { if (!busy()) pageWindow.location.reload(); });
    control('refresh-list').addEventListener('click', () => { if (!busy()) pageWindow.location.reload(); });
    control('save').addEventListener('click', () => saveSettings(false));
    control('save-refresh').addEventListener('click', () => saveSettings(true));
    control('menu').addEventListener('toggle', (event) => {
      if (event.newState === 'closed' && !control('menu').matches(':popover-open')) {
        closeMenu();
      }
    });
    control('menu').addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        closeMenu()?.focus();
        return;
      }
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const items = [...control('menu').querySelectorAll(`.${prefix}-menu-item:not(:disabled)`)];
      const index = items.indexOf(document.activeElement);
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
      items[next]?.focus();
    });
  };

  const openDrawer = (next = 'records') => {
    if (!drawer) initializeDrawer();
    if (!drawer.open) {
      locatedRule = undefined;
      const state = readRuleState();
      applySavedRules(state.rules);
      draftBase = { ...filters };
      draft = { ...filters };
      for (const [key, editor] of editors) { editor.input.value = ''; renderChips(key); }
      for (const editor of editors.values()) {
        editor.versionSignature = undefined;
      }
      showRuleVersions(state);
      control('rules-error').hidden = control('action-error').hidden = control('notice').hidden = true;
      drawer.showModal();
    }
    selectView(next);
    control(`${next}-tab`).focus();
  };
  const openSettings = () => openDrawer('rules');

  const emptyTopicList = (data) => {
    if (!data?.emptyNext && !data?.loadingNext) {
      return;
    }
    const router = pageWindow.Discourse?.__container__?.lookup('service:router');
    for (let route = router?.currentRoute; route; route = route.parent) {
      const list = route.attributes?.list;
      // XHR 先于站点模型更新分页地址，保持正在操作的按钮和键盘焦点。
      if (list && list === data.loadingNext) {
        return list;
      }
      if (list && list.more_topics_url === data.emptyNext && list.topics?.length === 0 && typeof list.loadMore === 'function') {
        return list;
      }
    }
  };

  const continueList = async () => {
    const data = pageData();
    const list = emptyTopicList(data);
    if (!list || data.loadingNext || list.loadingMore) {
      return;
    }
    data.loadingNext = list;
    data.nextFailed = false;
    renderContinue();
    try {
      // 由当前 Discourse 模型沿服务端分页链接取数，并把可见帖子追加到原列表。
      await list.loadMore();
    } catch {
      // Discourse 在成功回调中清除 loadingMore，失败后也应允许用户重试本页。
      list.set('loadingMore', false);
      data.nextFailed = true;
    } finally {
      data.loadingNext = null;
      renderContinue();
    }
  };

  const renderContinue = () => {
    const data = pages.get(displayedPage);
    const list = emptyTopicList(data);
    if (!list || !statusButton?.isConnected) {
      if (continueButton?.isConnected) {
        continueButton.remove();
      }
      return;
    }
    if (!continueButton) {
      continueButton = document.createElement('button');
      continueButton.type = 'button';
      continueButton.className = `${prefix}-continue`;
      continueButton.addEventListener('click', continueList);
    }
    const loading = Boolean(data.loadingNext || list.loadingMore);
    const label = loading ? '正在加载帖子…' : data.nextFailed ? '加载失败，重试下一页' : '继续加载帖子';
    if (continueButton.textContent !== label) {
      continueButton.textContent = label;
    }
    continueButton.setAttribute('aria-disabled', String(loading));
    if (continueButton.parentNode !== statusButton.parentNode) {
      statusButton.parentNode.append(continueButton);
    }
  };

  const mountStatus = () => {
    if (statusButton?.isConnected) {
      renderContinue();
      return;
    }
    const toolbar = document.querySelector('.navigation-controls');
    if (!toolbar) return;
    if (!statusButton) {
      statusButton = document.createElement('button');
      statusButton.type = 'button';
      statusButton.className = `${prefix}-launcher`;
      statusButton.innerHTML = `${icon('filter')}<span class="${prefix}-launcher-label">过滤</span>`;
      statusButton.setAttribute('aria-haspopup', 'dialog');
      statusButton.addEventListener('click', () => openDrawer());
    }
    toolbar.prepend(statusButton);
    renderStatus();
  };

  const installXhrFilter = () => {
    const originalOpen = pageWindow.XMLHttpRequest?.prototype.open;
    if (typeof originalOpen !== 'function') {
      return;
    }
    const requests = new WeakMap();
    const restoreFields = (xhr, originals) => {
      for (const [name, descriptor] of originals) {
        if (descriptor) {
          Object.defineProperty(xhr, name, descriptor);
        } else {
          delete xhr[name];
        }
      }
    };
    const replaceText = (xhr, request, payload) => {
      const filtered = { configurable: true, value: JSON.stringify(payload) };
      const originals = new Map();
      try {
        for (const name of ['responseText', 'response']) {
          const original = Object.getOwnPropertyDescriptor(xhr, name);
          Object.defineProperty(xhr, name, filtered);
          originals.set(name, original);
        }
      } catch {
        restoreFields(xhr, originals);
        return false;
      }
      request.originals = originals;
      return true;
    };

    const onStateChange = (xhr) => {
      const request = requests.get(xhr);
      if (xhr.readyState !== 4) {
        // 复用实例时，页面在新请求的 OPENED 事件中就应读到原生响应。
        if (request.originals) {
          restoreFields(xhr, request.originals);
          delete request.originals;
        }
        return;
      }
      if (request.processed) {
        return;
      }
      request.processed = true;
      if (xhr.status < 200 || xhr.status >= 300) {
        // 失败响应即使带帖子和分页字段，也不能推进站点尚未加载成功的列表。
        return;
      }

      const previousCategoryRevision = categoryRevision;
      try {
        const batches = [];
        const collect = (_topics, details, moreTopicsUrl) => batches.push({ details, moreTopicsUrl });
        if (xhr.responseType === 'json') {
          filterTopicPayload(xhr.response, activeRules(), categoriesById, collect, onCategoryChange);
        } else if (!xhr.responseType || xhr.responseType === 'text') {
          const payload = JSON.parse(xhr.responseText);
          const topics = payload?.topic_list?.topics;
          filterTopicPayload(payload, activeRules(), categoriesById, collect, onCategoryChange);
          if (topics !== payload?.topic_list?.topics && !replaceText(xhr, request, payload)) {
            // 文本改写失败时类别数据仍可用于预览，帖子不计入实际记录。
            batches.length = 0;
          }
        }
        refreshAfterResponse(request.key, batches, previousCategoryRevision, request.incremental);
      } catch {}
    };

    pageWindow.XMLHttpRequest.prototype.open = function (...args) {
      const result = originalOpen.apply(this, args);
      const origin = pageWindow.location.origin;
      const url = new URL(args[1], origin);
      const incremental = url.origin === origin && url.searchParams.has('topic_ids');
      // “显示新帖”使用当前列表模型发起请求，返回时地址栏可能已经切页。
      const key = incremental ? currentPage()
        : paginationPageKeys.get(listPageKey(url, origin, true)) || listPageKey(url, origin);
      if (!requests.has(this)) {
        this.addEventListener('readystatechange', () => onStateChange(this), true);
      }
      requests.set(this, { key, incremental, processed: false });
      return result;
    };
  };

  const installPreloadedFilter = () => {
    const process = () => {
      const element = document.getElementById('data-preloaded');
      if (!element) return false;
      try {
        const previousCategoryRevision = categoryRevision;
        const batches = [];
        const source = element.textContent;
        const filtered = filterPreloadedData(
          source,
          activeRules(),
          categoriesById,
          (_topics, details, moreTopicsUrl) => batches.push({ details, moreTopicsUrl }),
          onCategoryChange,
        );
        if (filtered !== source) {
          element.textContent = filtered;
        }
        refreshAfterResponse(currentPage(), batches, previousCategoryRevision);
        return true;
      } catch {
        // 预载节点可能早于完整 JSON 到达，解析成功后才可停止监听。
        return false;
      }
    };

    if (process()) return;
    const observer = new MutationObserver(() => {
      if (process()) observer.disconnect();
    });
    observer.observe(document, { childList: true, characterData: true, subtree: true });
  };

  installXhrFilter();
  installPreloadedFilter();
  mountStatus();
  // Discourse 切页时会重建工具栏；只挂载入口，不遍历或改动帖子行。
  const toolbarObserver = new MutationObserver(mountStatus);
  toolbarObserver.observe(document, { childList: true, subtree: true });
  // SPA 的地址可能晚于接口响应更新，按列表地址存放记录，切页时只切换展示。
  for (const method of ['pushState', 'replaceState']) {
    const original = pageWindow.history[method];
    pageWindow.history[method] = function (...args) {
      const result = original.apply(this, args);
      onRouteChange();
      return result;
    };
  }
  pageWindow.addEventListener('popstate', onRouteChange);
  pageWindow.addEventListener('focus', () => {
    const rulesChanged = refreshSavedRules();
    if (refreshAllowedTopics() || rulesChanged) {
      renderStatus();
    }
  });
  for (const key of [storageKeys.rules, storageKeys.ruleChange]) {
    GM_addValueChangeListener(key, (_key, _old, _next, remote) => {
      if (remote) {
        // 等扩展把同一批所有键应用到本页副本后，再读取规则。
        queueMicrotask(() => {
          if (refreshSavedRules()) {
            renderStatus();
          }
        });
      }
    });
  }
  GM_registerMenuCommand('设置帖子过滤词', openSettings);
}());
