const assert = require('node:assert/strict');
const { webcrypto } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const scriptPath = path.resolve(__dirname, '../scripts/linux-do-topic-filter.user.js');

test('过滤词按行清理，并按标题、标签和类别的既定规则匹配', () => {
  const {
    matchingCategoryKeywords,
    matchingExactKeywords,
    matchingKeywords,
    parseKeywords,
  } = require(scriptPath);

  assert.deepEqual(parseKeywords(' AI \n\n抽奖\nai\nAI 助手 '), ['AI', '抽奖', 'AI 助手']);
  assert.deepEqual(parseKeywords(null), []);
  assert.deepEqual(matchingKeywords('OpenAI 抽奖活动', ['ai', '抽奖', '教程']), ['ai', '抽奖']);
  assert.deepEqual(
    matchingExactKeywords(['人工智能', '开发调优'], ['人工智能', '人工', '开发']),
    ['人工智能'],
  );
  assert.deepEqual(
    matchingCategoryKeywords(['福利羊毛, Lv1'], ['福利羊毛', 'Lv1']),
    ['福利羊毛'],
  );
});

test('列表地址统一分页、标签和类别路径，保留影响列表的查询条件', () => {
  const { listPageKey } = require(scriptPath);
  const key = (value) => listPageKey(value, 'https://linux.do');
  assert.equal(key('/'), key('/latest.json?page=2'));
  assert.equal(key('/tag/444-tag/444'), key('/tag/444/l/latest.json?page=1'));
  assert.equal(key('/c/develop/4'), key('/c/4/l/latest.json'));
  assert.notEqual(key('/tag/444-tag/444/l/new'), key('/tag/444-tag/444'));
  assert.notEqual(key('/latest?order=created'), key('/latest'));
});

test('接口帖子在交给页面前过滤，并保留分页及原始帖子供预览', () => {
  const { filterTopicPayload, indexCategories } = require(scriptPath);
  const categoriesById = new Map();
  indexCategories([
    { id: 10, name: '福利羊毛' },
    { id: 11, name: 'Lv1', parent_category_id: 10 },
    { id: 12, name: '开发调优' },
  ], categoriesById);
  const topics = [
    { id: 1, slug: 'alpha', title: 'OpenAI 发布', tags: [], category_id: 12 },
    { id: 2, slug: 'beta', title: 'Beta 指南', tags: ['站务'], category_id: 11 },
    { id: 3, slug: 'gamma', title: 'Gamma 记录', tags: ['人工智能工具'], category_id: 12 },
  ];
  const payload = {
    users: [{ id: 99, username: 'tester' }],
    topic_list: {
      topics: structuredClone(topics),
      more_topics_url: '/latest?page=1',
    },
  };
  let remembered;

  assert.equal(filterTopicPayload(payload, {
    title: ['openai'],
    tag: ['人工智能'],
    category: ['福利羊毛'],
  }, categoriesById, (value) => { remembered = value; }), true);
  assert.deepEqual(payload.topic_list.topics.map(({ id }) => id), [3]);
  assert.deepEqual(remembered.map(({ id }) => id), [1, 2, 3]);
  assert.equal(payload.topic_list.more_topics_url, '/latest?page=1');
  assert.deepEqual(payload.users, [{ id: 99, username: 'tester' }]);
});

test('首屏预载数据先汇集类别，再过滤其中的帖子列表', () => {
  const { filterPreloadedData } = require(scriptPath);
  const source = JSON.stringify({
    topicList: JSON.stringify({
      topic_list: {
        topics: [
          { id: 1, title: '父类别帖子', tags: [], category_id: 10 },
          { id: 2, title: '子类别帖子', tags: [], category_id: 11 },
          { id: 3, title: '保留帖子', tags: [], category_id: 12 },
        ],
        more_topics_url: '/latest?page=1',
      },
    }),
    site: JSON.stringify({
      categories: [
        { id: 10, name: '福利羊毛' },
        { id: 11, name: 'Lv1', parent_category_id: 10 },
        { id: 12, name: '开发调优' },
      ],
    }),
  });
  const remembered = [];
  const result = JSON.parse(filterPreloadedData(
    source,
    { title: [], tag: [], category: ['福利羊毛'] },
    new Map(),
    (topics) => remembered.push(...topics),
  ));
  const list = JSON.parse(result.topicList);

  assert.deepEqual(list.topic_list.topics.map(({ id }) => id), [3]);
  assert.deepEqual(remembered.map(({ id }) => id), [1, 2, 3]);
  assert.equal(list.topic_list.more_topics_url, '/latest?page=1');
});

test('网盘资源自身有父类别时，首屏、后续帖子及预览均匹配自身和祖先名称', () => {
  const { filterPreloadedData, filterTopicPayload, topicDetails } = require(scriptPath);
  const categories = [
    { id: 14, name: '父类别示例' },
    { id: 94, name: '网盘资源', parent_category_id: 14 },
    { id: 95, name: '网盘资源, Lv1', parent_category_id: 94 },
    { id: 96, name: '网盘资源, Lv2', parent_category_id: 94 },
    { id: 97, name: '其他类别', parent_category_id: 14 },
    { id: 98, name: '网盘资源交流', parent_category_id: 14 },
  ];
  const topics = [
    { id: 2945709, title: '国学堂徐文兵梁冬《黄帝内经》第二季通天篇（完结）', category_id: 94 },
    { id: 2, title: '一级子类帖子', category_id: 95 },
    { id: 3, title: '二级子类帖子', category_id: 96 },
    { id: 4, title: '同级类别帖子', category_id: 97 },
    { id: 5, title: '近似名称帖子', category_id: 98 },
  ];
  const rules = { category: ['网盘资源'] };
  const categoriesById = new Map();
  const result = JSON.parse(filterPreloadedData(JSON.stringify({
    topicList: JSON.stringify({ topic_list: { topics } }),
    site: JSON.stringify({ categories }),
  }), rules, categoriesById));
  assert.deepEqual(JSON.parse(result.topicList).topic_list.topics.map(t => t.id), [4, 5]);

  const payload = { topic_list: { topics: structuredClone(topics) } };
  filterTopicPayload(payload, rules, categoriesById);
  assert.deepEqual(payload.topic_list.topics.map(t => t.id), [4, 5]);
  for (const topic of topics.slice(0, 3)) {
    assert.deepEqual(topicDetails(topic, rules, categoriesById).matches, [
      { label: '类别', keywords: ['网盘资源'] },
    ]);
  }
  const childRules = { category: ['网盘资源, Lv1'] };
  assert.equal(topicDetails(topics[0], childRules, categoriesById).matches.length, 0);
  assert.equal(topicDetails(topics[1], childRules, categoriesById).matches.length, 1);
  assert.equal(topicDetails(topics[2], childRules, categoriesById).matches.length, 0);
});

const activeRuleSaves = new WeakSet();
const changeListeners = new WeakMap();
const createBrowser = ({ initialStored, writeValue, writeValues, deleteValue, deleteValues, deferRemote, withToolbar = true } = {}) => {
  const script = fs.readFileSync(scriptPath, 'utf8');
  let document;
  class Element {
    constructor(tagName) {
      this.tagName = tagName;
      this.children = [];
      this.listeners = {};
      this.attributes = {};
      this.style = {};
      this.hidden = false;
      this.disabled = false;
      this.open = false;
      this.popoverOpen = false;
      this.value = '';
      this.className = '';
      this._text = '';
    }
    set value(value) {
      this._value = this.tagName === 'input' && this.type === 'text' ? value.replace(/[\r\n]/g, '') : value;
    }
    get value() { return this._value; }
    set textContent(value) { this.children = []; this._text = String(value); }
    get textContent() { return this._text + this.children.map((child) => child.textContent).join(''); }
    set innerHTML(value) {
      this.replaceChildren();
      const stack = [this];
      for (const token of value.match(/<[^>]+>|[^<]+/g) || []) {
        if (token.startsWith('</')) { stack.pop(); continue; }
        if (!token.startsWith('<')) { const text = new Element('#text'); text.textContent = token; stack.at(-1).append(text); continue; }
        const tag = token.match(/^<([\w-]+)/)?.[1];
        if (!tag) continue;
        const child = new Element(tag);
        const attrs = token.slice(tag.length + 1, token.endsWith('/>') ? -2 : -1);
        for (const attr of attrs.matchAll(/([\w:-]+)(?:="([^"]*)"|'([^']*)')?/g)) child.setAttribute(attr[1], attr[2] ?? attr[3] ?? '');
        stack.at(-1).append(child);
        if (!token.endsWith('/>') && !['input', 'br', 'hr', 'img'].includes(tag)) stack.push(child);
      }
    }
    setAttribute(name, value) {
      this.attributes[name] = String(value);
      if (name === 'class') this.className = String(value);
      if (name === 'id') this.id = value;
      if (name === 'hidden') this.hidden = true;
      if (name === 'disabled') this.disabled = true;
    }
    getAttribute(name) { return this.attributes[name]; }
    addEventListener(type, listener) { (this.listeners[type] ||= []).push(listener); }
    async dispatch(type, extra = {}) {
      const event = { target: this, currentTarget: this, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() {}, ...extra };
      for (const listener of this.listeners[type] || []) await listener(event);
      if (this[`on${type}`]) {
        await this[`on${type}`](event);
      }
      return event;
    }
    append(...children) {
      for (const child of children) {
        if (child.tagName === '#fragment') { this.append(...[...child.children]); continue; }
        if (child.parentNode) child.remove();
        child.parentNode = this;
        this.children.push(child);
      }
    }
    prepend(child) { this.append(child); this.children.unshift(this.children.pop()); }
    remove() { this.parentNode.children = this.parentNode.children.filter((child) => child !== this); this.parentNode = null; }
    replaceChildren(...children) { for (const child of this.children) child.parentNode = null; this.children = []; this._text = ''; this.append(...children); }
    get isConnected() { return this === document?.documentElement || !!this.parentNode?.isConnected; }
    matches(selector) {
      if (selector === ':popover-open') return this.popoverOpen;
      const enabled = selector.endsWith(':not(:disabled)');
      if (enabled) selector = selector.replace(':not(:disabled)', '');
      const match = selector.startsWith('.') ? this.className.split(/\s+/).includes(selector.slice(1)) : this.tagName === selector;
      return match && (!enabled || !this.disabled);
    }
    querySelectorAll(selector) { return this.children.flatMap((child) => [...(child.matches(selector) ? [child] : []), ...child.querySelectorAll(selector)]); }
    querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
    showModal() { this.open = true; }
    close() { this.open = false; this.dispatch('close'); }
    showPopover() { this.popoverOpen = true; }
    hidePopover() { this.popoverOpen = false; this.dispatch('toggle', { newState: 'closed' }); }
    focus() { document.activeElement = this; }
    scrollIntoView(options) { this.scrollOptions = options; }
    getBoundingClientRect() { return { top: 100, right: 1000, bottom: 136, width: 208, height: 100 }; }
  }
  class FakeXHR {
    constructor() { this.listeners = {}; this.readyState = 0; this.responseType = ''; }
    open(method, url) {
      this.method = method;
      this.url = url;
      this.status = 0;
      this.rawText = '';
      this.rawBody = null;
      this.setReadyState(1);
    }
    get responseText() {
      if (this.responseType && this.responseType !== 'text') {
        throw new DOMException('响应类型不是文本', 'InvalidStateError');
      }
      return this.rawText;
    }
    get response() { return this.responseType === 'json' ? this.rawBody : this.rawText; }
    addEventListener(type, listener) { (this.listeners[type] ||= []).push(listener); }
    respond(payload, status = 200) {
      this.status = status;
      this.rawBody = payload;
      this.rawText = typeof payload === 'string' ? payload : JSON.stringify(payload);
      this.setReadyState(4);
    }
    setReadyState(state) {
      this.readyState = state;
      for (const listener of this.listeners.readystatechange || []) {
        listener();
      }
    }
  }
  let preloadElement;
  const observers = [];
  class MutationObserver {
    constructor(callback) { this.callback = callback; this.disconnected = false; observers.push(this); }
    observe() {}
    disconnect() { this.disconnected = true; }
  }
  const body = new Element('body');
  const documentElement = new Element('html');
  document = {
    body, documentElement,
    createDocumentFragment: () => new Element('#fragment'),
    createElement: (tagName) => new Element(tagName),
    getElementById: (id) => id === 'data-preloaded' ? preloadElement : null,
    querySelector: (selector) => documentElement.querySelector(selector),
  };
  documentElement.append(body);
  let toolbar;
  const mountToolbar = () => { toolbar = new Element('div'); toolbar.className = 'navigation-controls'; body.append(toolbar); return toolbar; };
  if (withToolbar) mountToolbar();
  let reloadCount = 0;
  const windowListeners = {};
  const pageWindow = {
    XMLHttpRequest: FakeXHR,
    innerWidth: 1280, innerHeight: 900,
    addEventListener: (type, callback) => { windowListeners[type] = callback; },
    history: Object.fromEntries(['pushState', 'replaceState'].map((method) => [method, (_state, _title, value) => {
      if (value != null) { const url = new URL(value, 'https://linux.do'); pageWindow.location.pathname = url.pathname; pageWindow.location.search = url.search; }
    }])),
    location: { origin: 'https://linux.do', pathname: '/latest', search: '', reload: () => { reloadCount += 1; } },
  };
  const stored = initialStored instanceof Map ? initialStored : new Map(initialStored || [['keywords', 'alpha'], ['tagKeywords', ''], ['categoryKeywords', '福利羊毛']]);
  const replica = deferRemote ? new Map(stored) : stored;
  if (!changeListeners.has(stored)) {
    changeListeners.set(stored, []);
  }
  const setValue = (key, value) => writeValue ? writeValue(key, value, stored) : stored.set(key, value);
  let menuCommand;
  vm.runInNewContext(script, {
    document, URL, MutationObserver, unsafeWindow: pageWindow, crypto: webcrypto, queueMicrotask,
    navigator: { locks: { async request(name, options, callback) {
      assert.equal(options.ifAvailable, true);
      if (activeRuleSaves.has(stored)) {
        return callback(null);
      }
      activeRuleSaves.add(stored);
      try {
        return await callback({ name });
      } finally {
        activeRuleSaves.delete(stored);
      }
    } } },
    GM: {
      async setValues(values) {
        if (writeValues) {
          await writeValues(values, stored);
        } else {
          for (const [key, value] of Object.entries(values)) {
            stored.set(key, value);
          }
        }
        for (const [key, value] of Object.entries(values)) {
          replica.set(key, value);
        }
        for (const listener of changeListeners.get(stored)) {
          if (!(listener.key in values)) {
            continue;
          }
          const remote = listener.window !== pageWindow;
          const deliver = () => {
            if (remote && listener.replica !== stored) {
              for (const [key, value] of Object.entries(values)) {
                listener.replica.set(key, value);
              }
            }
            listener.callback(listener.key, undefined, values[listener.key], remote);
          };
          if (remote && listener.deferRemote) {
            listener.deferRemote(deliver);
          } else {
            deliver();
          }
        }
      },
      async deleteValues(keys) {
        if (deleteValues) {
          await deleteValues(keys);
        }
        for (const key of keys) {
          stored.delete(key);
          replica.delete(key);
        }
      },
    },
    GM_addValueChangeListener: (key, callback) => changeListeners.get(stored).push({ key, callback, window: pageWindow, replica, deferRemote }),
    GM_getValue: (key, fallback) => replica.get(key) ?? fallback,
    GM_listValues: () => [...replica.keys()],
    GM_deleteValue: (key) => deleteValue ? deleteValue(key, stored) : stored.delete(key),
    GM_registerMenuCommand: (_label, callback) => { menuCommand = callback; },
    GM_setValue: setValue,
  });
  return {
    Element, FakeXHR, body, documentElement, document, stored, pageWindow, menuCommand, windowListeners, mountToolbar,
    setPreload: (element) => { preloadElement = element; },
    observe: () => { for (const observer of observers) if (!observer.disconnected) observer.callback(); },
    get observerDisconnected() { return observers[0].disconnected; },
    get reloadCount() { return reloadCount; },
    get toolbar() { return toolbar; },
    get launcher() { return documentElement.querySelector('.houmao-linux-do-topic-filter-launcher'); },
    get drawer() { return body.querySelector('dialog'); },
  };
};

const control = (drawer, name) => drawer.querySelector(`.houmao-linux-do-topic-filter-${name}`);
const persistedRules = (stored) => {
  const browser = createBrowser({ initialStored: [...stored] });
  browser.menuCommand();
  return Object.fromEntries(['title', 'category', 'tag'].map((key) => [key,
    control(browser.drawer, `${key}-chips`).querySelectorAll('.houmao-linux-do-topic-filter-chip-label').map((chip) => chip.textContent).join('\n'),
  ]));
};
const respondTopics = (browser, topics, url = '/latest.json', type = '') => {
  const xhr = new browser.FakeXHR();
  xhr.responseType = type;
  xhr.open('GET', url);
  const next = new URL(url, 'https://linux.do');
  next.pathname = next.pathname.replace(/\.json$/, '');
  next.searchParams.set('page', '2');
  xhr.respond({ topic_list: { topics, more_topics_url: `${next.pathname}${next.search}` } });
  return type === 'json' ? xhr.response : JSON.parse(xhr.responseText);
};
const titles = (list) => list.querySelectorAll('.houmao-linux-do-topic-filter-topic-link').map((link) => link.textContent);
const togglePreviewList = async (browser, name, open) => {
  const details = control(browser.drawer, name).parentNode;
  details.open = open;
  await details.dispatch('toggle');
};
const addKeyword = async (browser, key, value) => {
  const input = control(browser.drawer, `${key}-input`);
  input.value = value;
  return input.dispatch('keydown', { key: 'Enter' });
};
const removeKeywords = async (browser, key) => {
  for (const button of control(browser.drawer, `${key}-chips`).querySelectorAll('button')) await button.dispatch('click');
};
const openRowMenu = async (browser, list, index = 0) => {
  const trigger = control(browser.drawer, list).querySelectorAll('.houmao-linux-do-topic-filter-topic-menu')[index];
  await trigger.dispatch('click');
  return control(browser.drawer, 'menu');
};
const showRetained = async (browser) => {
  await control(browser.drawer, 'header-menu').dispatch('click');
  await control(browser.drawer, 'menu').querySelector('button').dispatch('click');
};

test('工具栏晚到与 SPA 重建后仍只有一个入口，非列表可从脚本菜单打开', () => {
  const browser = createBrowser({ withToolbar: false });
  assert.equal(browser.launcher, null);
  browser.menuCommand();
  assert.equal(browser.drawer.open, true);
  assert.equal(control(browser.drawer, 'rules-panel').hidden, false);
  browser.mountToolbar();
  browser.observe();
  const launcher = browser.launcher;
  assert.equal(launcher.parentNode, browser.toolbar);
  browser.observe();
  assert.equal(browser.toolbar.children.length, 1);
  browser.toolbar.remove();
  browser.mountToolbar();
  browser.observe();
  assert.equal(browser.launcher, launcher);
  assert.equal(browser.toolbar.children.length, 1);
});

test('首屏分段预载及后续 XHR 均过滤，入口展示实际数量', async () => {
  const browser = createBrowser();
  const preload = new browser.Element('script');
  browser.setPreload(preload);
  browser.observe();
  assert.equal(browser.observerDisconnected, false);
  preload.textContent = '{"site":';
  browser.observe();
  assert.equal(browser.observerDisconnected, false);
  preload.textContent = JSON.stringify({
    topicList: JSON.stringify({ topic_list: { topics: [
      { id: 1, title: 'Alpha 发布', category_id: 12 },
      { id: 2, title: 'Beta 指南', category_id: 11 },
      { id: 3, title: 'Gamma 记录', category_id: 12 },
    ], more_topics_url: '/latest?page=1' } }),
    site: JSON.stringify({ categories: [{ id: 10, name: '福利羊毛' }, { id: 11, name: 'Lv1', parent_category_id: 10 }, { id: 12, name: '开发调优' }] }),
  });
  browser.observe();
  assert.equal(browser.observerDisconnected, true);
  assert.deepEqual(JSON.parse(JSON.parse(preload.textContent).topicList).topic_list.topics.map((t) => t.id), [3]);
  assert.equal(browser.launcher.textContent, '过滤 2');
  await browser.launcher.dispatch('click');
  assert.equal(control(browser.drawer, 'actual-status').textContent, '本页已读取 3 条，已过滤 2 条');
  assert.deepEqual(titles(control(browser.drawer, 'actual-list')), ['Alpha 发布', 'Beta 指南']);
  const payload = respondTopics(browser, [{ id: 6, title: '后续类别帖子', category_id: 11 }], '/latest.json?page=1');
  assert.equal(payload.topic_list.topics.length, 0);
  assert.equal(payload.topic_list.more_topics_url, '/latest?page=2');
  assert.equal(browser.launcher.textContent, '过滤 3');
});

test('空结果与尚无数据分开，重复帖子不增加计数，实际原因不随草稿变化', async () => {
  const browser = createBrowser();
  await browser.launcher.dispatch('click');
  assert.match(control(browser.drawer, 'empty-title').textContent, /尚未取得/);
  respondTopics(browser, []);
  assert.equal(control(browser.drawer, 'empty-title').textContent, '这一页没有命中规则');
  assert.match(control(browser.drawer, 'actual-status').textContent, /已读取 0 条/);
  const topics = [{ id: 1, title: 'Alpha 发布' }, { id: 2, title: 'Beta 指南' }];
  respondTopics(browser, topics);
  respondTopics(browser, topics, '/latest.json?page=1');
  assert.match(control(browser.drawer, 'actual-status').textContent, /已读取 2 条/);
  await control(browser.drawer, 'rules-tab').dispatch('click');
  await removeKeywords(browser, 'title');
  await addKeyword(browser, 'title', 'beta');
  await togglePreviewList(browser, 'preview', true);
  assert.deepEqual(titles(control(browser.drawer, 'preview')), ['Beta 指南']);
  await control(browser.drawer, 'records-tab').dispatch('click');
  assert.deepEqual(titles(control(browser.drawer, 'actual-list')), ['Alpha 发布']);
  assert.equal(control(browser.drawer, 'actual-list').querySelector('.houmao-linux-do-topic-filter-match').textContent, '标题包含「alpha」');
  await control(browser.drawer, 'rules-tab').dispatch('click');
  assert.deepEqual(titles(control(browser.drawer, 'preview')), ['Beta 指南']);
  await control(browser.drawer, 'save').dispatch('click');
  assert.equal(persistedRules(browser.stored).title, 'beta');
  assert.equal(browser.reloadCount, 0);
  assert.match(control(browser.drawer, 'notice-text').textContent, /已保存/);
  await control(browser.drawer, 'records-tab').dispatch('click');
  assert.deepEqual(titles(control(browser.drawer, 'actual-list')), ['Alpha 发布']);
  assert.deepEqual(respondTopics(browser, [{ id: 3, title: 'Beta 新帖' }, { id: 4, title: 'Alpha 新帖' }]).topic_list.topics.map((t) => t.id), [4]);
});

test('词条支持去重、多行粘贴与中文输入法；切页签保留草稿，关闭后丢弃', async () => {
  const browser = createBrowser({ initialStored: [] });
  browser.menuCommand();
  assert.equal(control(browser.drawer, 'preview-hint').textContent, '添加规则后查看命中结果');
  const input = control(browser.drawer, 'title-input');
  input.value = '中文';
  const composing = await input.dispatch('keydown', { key: 'Enter', isComposing: true });
  assert.equal(composing.defaultPrevented, false);
  assert.equal(control(browser.drawer, 'title-chips').children.length, 0);
  await input.dispatch('keydown', { key: 'Enter' });
  await addKeyword(browser, 'title', ' AI ');
  await addKeyword(browser, 'title', 'ai');
  input.value = '抽临时取'; input.selectionStart = 1; input.selectionEnd = 3;
  const pasted = await input.dispatch('paste', { clipboardData: { getData: () => '奖\r\nAI\r限时领' } });
  assert.equal(pasted.defaultPrevented, true);
  assert.deepEqual(control(browser.drawer, 'title-chips').querySelectorAll('.houmao-linux-do-topic-filter-chip-label').map((e) => e.textContent), ['中文', 'AI', '抽奖', '限时领取']);
  await addKeyword(browser, 'category', '网盘资源, Lv1');
  assert.equal(control(browser.drawer, 'category-chips').children.length, 1);
  await control(browser.drawer, 'records-tab').dispatch('click');
  await control(browser.drawer, 'rules-tab').dispatch('click');
  assert.equal(control(browser.drawer, 'title-chips').children.length, 4);
  await control(browser.drawer, 'close').dispatch('click');
  browser.menuCommand();
  assert.equal(control(browser.drawer, 'title-chips').children.length, 0);
  assert.equal(control(browser.drawer, 'category-chips').children.length, 0);
  assert.equal(browser.stored.size, 0);
});

test('规则输入尚未按回车时，预览及保存也包含待添加词条', async () => {
  const browser = createBrowser({ initialStored: [] });
  respondTopics(browser, [{ id: 1, title: 'Beta' }]);
  browser.menuCommand();
  control(browser.drawer, 'title-input').value = 'Beta';
  await control(browser.drawer, 'title-input').dispatch('input');
  assert.equal(control(browser.drawer, 'status').textContent, '预计过滤 1 条');
  await control(browser.drawer, 'save').dispatch('click');
  assert.equal(persistedRules(browser.stored).title, 'Beta');
  assert.equal(control(browser.drawer, 'title-input').value, '');
});

test('接口先于地址变化和旧页迟到响应均不串页', () => {
  const browser = createBrowser();
  respondTopics(browser, [{ id: 1, title: 'Alpha 首页' }]);
  respondTopics(browser, [{ id: 2, title: '标签页保留' }], '/tag/444/l/latest.json', 'json');
  assert.equal(browser.launcher.textContent, '过滤 1');
  browser.pageWindow.history.pushState({}, '', '/tag/444-tag/444');
  assert.equal(browser.launcher.textContent, '过滤 0');
  respondTopics(browser, [{ id: 3, title: 'Alpha 迟到' }], '/latest.json?page=2');
  assert.equal(browser.launcher.textContent, '过滤 0');
  browser.pageWindow.history.pushState({}, '', '/t/topic/123');
  assert.match(browser.launcher.title, /尚未取得/);
  browser.pageWindow.location.pathname = '/latest'; browser.windowListeners.popstate();
  assert.equal(browser.launcher.textContent, '过滤 2');
});

test('真实标签页分页附带标签参数时，沿 more_topics_url 累计到当前列表', async () => {
  const browser = createBrowser();
  browser.pageWindow.history.pushState({}, '', '/tag/444-tag/444');
  // 来自 LINUX DO 人工智能标签页的预载分页地址，地址栏没有这两项标签参数。
  const moreUrl = (page) => `/tag/444-tag/444?match_all_tags=true&page=${page}&tags%5B%5D=%E4%BA%BA%E5%B7%A5%E6%99%BA%E8%83%BD`;
  const requestUrl = (page) => moreUrl(page).replace('/444?', '/444.json?');
  const preload = new browser.Element('script');
  preload.textContent = JSON.stringify({ topic_list: JSON.stringify({ topic_list: {
    topics: [{ id: 1, title: 'Alpha 首屏' }, { id: 2, title: '首屏保留' }],
    more_topics_url: moreUrl(1),
  } }) });
  browser.setPreload(preload);
  browser.observe();
  await browser.launcher.dispatch('click');

  const first = new browser.FakeXHR();
  first.open('GET', requestUrl(1));
  first.respond({ topic_list: {
    topics: [{ id: 3, title: 'Alpha 第二页' }, { id: 4, title: '第二页保留' }],
    more_topics_url: moreUrl(2),
  } });
  assert.deepEqual(JSON.parse(first.responseText).topic_list.topics.map((topic) => topic.id), [4]);
  assert.equal(control(browser.drawer, 'actual-status').textContent, '本页已读取 4 条，已过滤 2 条');

  const second = new browser.FakeXHR();
  second.responseType = 'json';
  second.open('GET', requestUrl(2));
  second.respond({ topic_list: {
    topics: [{ id: 4, title: '第二页保留' }, { id: 5, title: 'Alpha 第三页' }, { id: 6, title: '第三页保留' }],
    more_topics_url: null,
  } });
  assert.equal(control(browser.drawer, 'actual-status').textContent, '本页已读取 6 条，已过滤 3 条');
  assert.deepEqual(titles(control(browser.drawer, 'actual-list')), ['Alpha 首屏', 'Alpha 第二页', 'Alpha 第三页']);
  await control(browser.drawer, 'rules-tab').dispatch('click');
  assert.equal(control(browser.drawer, 'status').textContent, '预计过滤 3 条');
});

test('分页归属来自服务器链接，切换排序后迟到的分页仍记回原列表', async () => {
  const browser = createBrowser();
  const pathname = '/tag/444-tag/444';
  const more = `${pathname}?match_all_tags=true&page=1&tags%5B%5D=人工智能`;
  browser.pageWindow.history.pushState({}, '', pathname);
  const first = new browser.FakeXHR();
  first.open('GET', `${pathname}.json`);
  first.respond({ topic_list: { topics: [{ id: 1, title: 'Alpha 最新列表' }], more_topics_url: more } });
  const pending = new browser.FakeXHR();
  pending.open('GET', more.replace('/444?', '/444.json?'));

  browser.pageWindow.history.pushState({}, '', `${pathname}?order=created`);
  const sorted = new browser.FakeXHR();
  sorted.open('GET', `${pathname}.json?order=created`);
  sorted.respond({ topic_list: { topics: [{ id: 2, title: '按创建时间保留' }], more_topics_url: `${more}&order=created` } });
  pending.respond({ topic_list: { topics: [{ id: 3, title: 'Alpha 最新列表迟到分页' }] } });
  await browser.launcher.dispatch('click');
  assert.equal(control(browser.drawer, 'actual-status').textContent, '本页已读取 1 条，已过滤 0 条');

  const sortedPage = new browser.FakeXHR();
  sortedPage.open('GET', `${more.replace('/444?', '/444.json?')}&order=created`);
  sortedPage.respond({ topic_list: { topics: [{ id: 4, title: 'Alpha 创建时间分页' }] } });
  assert.equal(control(browser.drawer, 'actual-status').textContent, '本页已读取 2 条，已过滤 1 条');
  browser.pageWindow.history.pushState({}, '', pathname);
  assert.equal(control(browser.drawer, 'actual-status').textContent, '本页已读取 2 条，已过滤 2 条');
});

test('更多菜单放行单帖，保留清单可撤销；刷新后优先于三类过滤', async () => {
  const browser = createBrowser({ initialStored: [['keywords', 'alpha'], ['tagKeywords', '抽奖'], ['categoryKeywords', '福利羊毛']] });
  const topic = { id: 42, title: 'Alpha 抽奖', tags: ['抽奖'], category_id: 10 };
  const source = JSON.stringify({ site: JSON.stringify({ categories: [{ id: 10, name: '福利羊毛' }] }), topicList: JSON.stringify({ topic_list: { topics: [topic] } }) });
  const preload = new browser.Element('script'); preload.textContent = source; browser.setPreload(preload); browser.observe();
  await browser.launcher.dispatch('click');
  assert.equal(control(browser.drawer, 'actual-list').querySelectorAll('.houmao-linux-do-topic-filter-topic-menu').length, 1);
  const menu = await openRowMenu(browser, 'actual-list');
  assert.equal(menu.popoverOpen, true);
  assert.equal(menu.children[0].textContent, '打开帖子');
  await menu.children[1].dispatch('click');
  assert.equal(menu.popoverOpen, false);
  assert.equal(browser.stored.get('allowedTopic:42'), 'Alpha 抽奖');
  assert.match(control(browser.drawer, 'notice-text').textContent, /已保留此帖/);
  assert.equal(browser.launcher.textContent, '过滤 1 · 待刷新');
  await control(browser.drawer, 'rules-tab').dispatch('click');
  assert.equal(control(browser.drawer, 'status').textContent, '预计过滤 0 条');
  await showRetained(browser);
  assert.equal(control(browser.drawer, 'heading').textContent, '保留清单');
  assert.deepEqual(titles(control(browser.drawer, 'retained-list')), ['Alpha 抽奖']);
  await control(browser.drawer, 'back').dispatch('click');
  assert.equal(control(browser.drawer, 'rules-panel').hidden, false);

  const next = createBrowser({ initialStored: [...browser.stored] });
  const nextPreload = new next.Element('script'); nextPreload.textContent = source; next.setPreload(nextPreload); next.observe();
  assert.equal(JSON.parse(JSON.parse(nextPreload.textContent).topicList).topic_list.topics.length, 1);
  assert.equal(respondTopics(next, [topic], '/latest.json?page=1', 'json').topic_list.topics.length, 1);
  await next.launcher.dispatch('click'); await showRetained(next);
  const revoke = await openRowMenu(next, 'retained-list');
  await revoke.children[1].dispatch('click');
  assert.equal(next.stored.has('allowedTopic:42'), false);
  assert.equal(control(next.drawer, 'retained-empty').hidden, false);
  assert.equal(respondTopics(next, [topic]).topic_list.topics.length, 0);
});

test('放行保存失败时显示错误，原过滤仍生效', async () => {
  const browser = createBrowser({ writeValue: () => Promise.reject(new Error('storage failed')) });
  const topic = { id: 1, title: 'Alpha 发布' };
  respondTopics(browser, [topic]); await browser.launcher.dispatch('click');
  const menu = await openRowMenu(browser, 'actual-list'); await menu.children[1].dispatch('click');
  assert.equal(control(browser.drawer, 'action-error').hidden, false);
  assert.equal(respondTopics(browser, [topic]).topic_list.topics.length, 0);
  assert.equal(browser.reloadCount, 0);
});

test('两个已打开的页面同时保留不同帖子，撤销旧帖也不会覆盖另一页的保留项', async () => {
  const shared = new Map([['keywords', 'Alpha'], ['allowedTopics', [{ id: '9', title: '旧帖' }]]]);
  const writes = [];
  const writeValue = (key, value) => new Promise((resolve) => {
    writes.push(() => { shared.set(key, value); resolve(); });
  });
  const first = createBrowser({ initialStored: shared, writeValue });
  const second = createBrowser({ initialStored: shared, writeValue });
  const topics = [{ id: 1, title: 'Alpha 一' }, { id: 2, title: 'Alpha 二' }];
  for (const browser of [first, second]) {
    respondTopics(browser, topics);
    await browser.launcher.dispatch('click');
  }
  const firstMenu = await openRowMenu(first, 'actual-list', 0);
  const secondMenu = await openRowMenu(second, 'actual-list', 1);
  const pendingFirst = firstMenu.children[1].dispatch('click');
  const pendingSecond = secondMenu.children[1].dispatch('click');
  writes[1]();
  await pendingSecond;
  writes[0]();
  await pendingFirst;
  second.windowListeners.focus();
  assert.deepEqual(respondTopics(second, topics).topic_list.topics, topics);
  await showRetained(first);
  assert.deepEqual(titles(control(first.drawer, 'retained-list')).sort(), ['Alpha 一', 'Alpha 二', '旧帖']);
  const removeOld = await openRowMenu(first, 'retained-list', 0);
  const pendingRemove = removeOld.children[1].dispatch('click');
  writes[2]();
  await pendingRemove;
  const reopened = createBrowser({ initialStored: shared });
  await reopened.launcher.dispatch('click');
  await showRetained(reopened);
  assert.deepEqual(titles(control(reopened.drawer, 'retained-list')).sort(), ['Alpha 一', 'Alpha 二']);
});

test('取消保留写入失败时维持原有放行', async () => {
  const browser = createBrowser({
    initialStored: [['keywords', 'Alpha'], ['allowedTopic:1', 'Alpha 一']],
    deleteValue: () => Promise.reject(new Error('delete failed')),
  });
  await browser.launcher.dispatch('click');
  await showRetained(browser);
  const menu = await openRowMenu(browser, 'retained-list');
  await menu.children[1].dispatch('click');
  assert.equal(control(browser.drawer, 'action-error').hidden, false);
  assert.deepEqual(titles(control(browser.drawer, 'retained-list')), ['Alpha 一']);
  assert.equal(respondTopics(browser, [{ id: 1, title: 'Alpha 一' }]).topic_list.topics.length, 1);
});

test('保存并刷新等待写入且阻止重复提交，失败后保留草稿与编辑能力', async () => {
  const writes = [];
  const browser = createBrowser({ writeValues: (values, stored) => new Promise((resolve) => writes.push(() => {
    for (const [key, value] of Object.entries(values)) {
      stored.set(key, value);
    }
    resolve();
  })) });
  browser.menuCommand(); await removeKeywords(browser, 'title');
  control(browser.drawer, 'title-input').value = 'beta';
  const pending = control(browser.drawer, 'save-refresh').dispatch('click');
  assert.equal(control(browser.drawer, 'title-input').disabled, true);
  await control(browser.drawer, 'save-refresh').dispatch('click');
  assert.equal(writes.length, 1);
  assert.equal((await browser.drawer.dispatch('cancel')).defaultPrevented, true);
  assert.equal(browser.reloadCount, 0); writes[0](); await pending;
  assert.equal(browser.reloadCount, 1);
  assert.equal(persistedRules(browser.stored).title, 'beta');

  const failed = createBrowser({ writeValues: () => Promise.reject(new Error('storage failed')) });
  failed.menuCommand(); await removeKeywords(failed, 'title'); await addKeyword(failed, 'title', 'beta');
  await control(failed.drawer, 'save-refresh').dispatch('click');
  assert.equal(failed.reloadCount, 0); assert.equal(failed.drawer.open, true);
  assert.equal(control(failed.drawer, 'rules-error').hidden, false);
  assert.equal(control(failed.drawer, 'title-input').disabled, false);
  assert.equal(control(failed.drawer, 'title-chips').textContent, 'beta');
  assert.equal(respondTopics(failed, [{ id: 1, title: 'Alpha' }]).topic_list.topics.length, 0);
});

test('页签及更多菜单支持键盘导航，Escape 关闭菜单并归还焦点', async () => {
  const browser = createBrowser(); respondTopics(browser, [{ id: 1, title: 'Alpha' }]);
  await browser.launcher.dispatch('click');
  await control(browser.drawer, 'records-tab').dispatch('keydown', { key: 'ArrowRight' });
  assert.equal(browser.document.activeElement, control(browser.drawer, 'rules-tab'));
  await control(browser.drawer, 'rules-tab').dispatch('keydown', { key: 'Home' });
  const menu = await openRowMenu(browser, 'actual-list');
  assert.equal(browser.document.activeElement, menu.children[0]);
  await menu.dispatch('keydown', { key: 'ArrowDown' });
  assert.equal(browser.document.activeElement, menu.children[1]);
  await menu.dispatch('keydown', { key: 'Escape' });
  assert.equal(menu.popoverOpen, false);
  assert.equal(browser.document.activeElement, control(browser.drawer, 'actual-list').querySelector('button'));
});

test('后台列表响应保留当前菜单与焦点，前进、后退及切换排序会关闭旧菜单', async () => {
  const browser = createBrowser();
  respondTopics(browser, [{ id: 1, title: 'Alpha 甲' }]);
  respondTopics(browser, [{ id: 2, title: 'Alpha 乙' }], '/top.json');
  await browser.launcher.dispatch('click');
  const list = control(browser.drawer, 'actual-list');
  const trigger = list.querySelector('button');
  const menu = await openRowMenu(browser, 'actual-list');
  respondTopics(browser, [{ id: 3, title: 'Alpha 丙' }], '/top.json?page=1');
  assert.equal(list.querySelector('button'), trigger);
  assert.equal(menu.popoverOpen, true);
  await menu.dispatch('keydown', { key: 'Escape' });
  assert.equal(browser.document.activeElement, trigger);
  for (const navigate of [
    () => browser.pageWindow.history.pushState({}, '', '/top'),
    () => { browser.pageWindow.location.pathname = '/latest'; browser.windowListeners.popstate(); },
    () => browser.pageWindow.history.replaceState({}, '', '/latest?order=created'),
  ]) {
    await openRowMenu(browser, 'actual-list');
    navigate();
    assert.equal(menu.popoverOpen, false);
    assert.equal(menu.children.length, 0);
    assert.equal(browser.document.activeElement, control(browser.drawer, 'records-tab'));
  }
  assert.equal(browser.stored.has('allowedTopic:1'), false);
});

test('规则跨页同步并合并不同组，同组冲突保留草稿且不刷新，核对后可再次保存', async () => {
  const shared = new Map();
  const a = createBrowser({ initialStored: shared });
  const b = createBrowser({ initialStored: shared });
  a.menuCommand();
  b.menuCommand();
  await addKeyword(a, 'title', '抽奖');
  control(b.drawer, 'tag-input').value = '交易';
  await control(a.drawer, 'save').dispatch('click');
  assert.equal(control(b.drawer, 'title-chips').textContent, '抽奖');
  assert.equal(control(b.drawer, 'tag-input').value, '交易');
  assert.equal(respondTopics(b, [{ id: 1, title: '今日抽奖' }]).topic_list.topics.length, 0);
  await control(b.drawer, 'save').dispatch('click');
  assert.deepEqual(persistedRules(shared), { title: '抽奖', tag: '交易', category: '' });

  await addKeyword(a, 'title', '甲词');
  control(b.drawer, 'title-input').value = '乙词';
  await control(a.drawer, 'save').dispatch('click');
  await control(b.drawer, 'save-refresh').dispatch('click');
  assert.equal(b.reloadCount, 0);
  assert.equal(persistedRules(shared).title, '抽奖\n甲词');
  assert.match(control(b.drawer, 'rules-error').textContent, /甲词.*草稿已保留/);
  assert.match(control(b.drawer, 'title-chips').textContent, /乙词/);
  await control(b.drawer, 'save').dispatch('click');
  assert.equal(persistedRules(shared).title, '抽奖\n乙词');
  assert.equal(persistedRules(shared).tag, '交易');

  await control(a.drawer, 'close').dispatch('click');
  shared.set('ruleVersion:category:external', '重新打开时读取');
  a.menuCommand();
  assert.equal(control(a.drawer, 'category-chips').textContent, '重新打开时读取');
});

test('两个窗口同时保存时保留未取得写入权的草稿，重试会重新检查存储', async () => {
  const shared = new Map();
  let finishWrite;
  const a = createBrowser({ initialStored: shared, writeValues: (values) => new Promise((resolve) => {
    finishWrite = () => {
      for (const [key, value] of Object.entries(values)) {
        shared.set(key, value);
      }
      resolve();
    };
  }) });
  const b = createBrowser({ initialStored: shared });
  a.menuCommand();
  b.menuCommand();
  await addKeyword(a, 'title', '抽奖');
  await addKeyword(b, 'tag', '交易');
  const first = control(a.drawer, 'save').dispatch('click');
  await control(b.drawer, 'save-refresh').dispatch('click');
  assert.equal(b.reloadCount, 0);
  assert.match(control(b.drawer, 'rules-error').textContent, /另一个标签页正在保存/);
  assert.equal(control(b.drawer, 'tag-chips').textContent, '交易');
  finishWrite();
  await first;
  // 即使变更通知尚未触发，提交仍重新读取已保存的配置。
  shared.set('ruleVersion:category:external', '新版类别');
  await control(b.drawer, 'save').dispatch('click');
  assert.deepEqual(persistedRules(shared), { title: '抽奖', tag: '交易', category: '新版类别' });
});

test('扩展延迟整批通知时，不同组先后保存不会互相覆盖，同组未见版本保留到明确解决', async () => {
  const shared = new Map([
    ['filterRules', { title: '', tag: '', category: '更早的类别' }],
    ['ruleVersion:category:seed', '旧类别'],
  ]);
  const notices = [];
  const options = { initialStored: shared, deferRemote: (deliver) => notices.push(deliver) };
  const a = createBrowser(options);
  const b = createBrowser(options);
  const flush = async () => {
    for (const deliver of notices.splice(0)) {
      deliver();
    }
    await Promise.resolve();
  };
  a.menuCommand();
  b.menuCommand();
  await addKeyword(a, 'title', '抽奖');
  await addKeyword(b, 'tag', '交易');
  await control(a.drawer, 'save').dispatch('click');
  assert.equal(control(b.drawer, 'title-chips').textContent, '');
  await control(b.drawer, 'save').dispatch('click');
  assert.deepEqual(persistedRules(shared), { title: '抽奖', tag: '交易', category: '旧类别' });
  await flush();
  await addKeyword(a, 'category', '甲类');
  await addKeyword(b, 'category', '乙类');
  await control(a.drawer, 'save').dispatch('click');
  await control(b.drawer, 'save').dispatch('click');
  const parallel = createBrowser({ initialStored: [...shared] });
  parallel.menuCommand();
  assert.deepEqual(new Set(persistedRules(shared).category.split('\n')), new Set(['旧类别', '甲类', '乙类']));
  assert.equal(control(parallel.drawer, 'category-resolve').parentNode.hidden, false);
  await flush();
  assert.match(control(a.drawer, 'category-resolve').parentNode.textContent, /甲类/);
  assert.match(control(a.drawer, 'category-resolve').parentNode.textContent, /乙类/);
  await control(a.drawer, 'save-refresh').dispatch('click');
  assert.equal(a.reloadCount, 0);
  assert.match(control(a.drawer, 'rules-error').textContent, /并行保存/);
  // 仅保存标签不能替用户解决类别的并行编辑。
  await addKeyword(a, 'tag', '新增');
  await control(a.drawer, 'save').dispatch('click');
  assert.equal(control(a.drawer, 'category-resolve').parentNode.hidden, false);
  await control(a.drawer, 'category-resolve').dispatch('click');
  await control(a.drawer, 'save').dispatch('click');
  await flush();
  assert.deepEqual(persistedRules(shared), { title: '抽奖', tag: '交易\n新增', category: '旧类别\n甲类' });
  assert.equal(control(b.drawer, 'category-resolve').parentNode.hidden, true);
  assert.equal([...shared.keys()].filter((name) => name.startsWith('ruleVersion:category:')).length, 1);
});

test('删除空版本标记失败不会恢复旧词条，下一次写入可清理标记', async () => {
  const oldId = 'ruleVersion:title:old';
  const store = new Map([[oldId, '旧词'], ['keywords', '更早旧词']]);
  let rejectCleanup = true;
  const browser = createBrowser({ initialStored: store, deleteValues: () => {
    if (rejectCleanup) {
      throw new Error('暂时无法删除标记');
    }
  } });
  browser.menuCommand();
  await removeKeywords(browser, 'title');
  await control(browser.drawer, 'save').dispatch('click');
  assert.equal(control(browser.drawer, 'rules-error').hidden, true);
  assert.equal(store.get(oldId), null);
  assert.equal(persistedRules(store).title, '');
  rejectCleanup = false;
  await addKeyword(browser, 'tag', '工具');
  await control(browser.drawer, 'save').dispatch('click');
  assert.equal(store.has(oldId), false);
  assert.deepEqual(persistedRules(store), { title: '', category: '', tag: '工具' });
});

test('零命中仍收集统计，预载原文、JSON 数组引用和文本 XHR 读取入口保持原样', async () => {
  const { filterTopicPayload, filterPreloadedData } = require(scriptPath);
  const rows = [{ id: 7, title: '普通帖', tags: ['工具'] }];
  const payload = { topic_list: { topics: rows, more_topics_url: '/latest?page=1' } };
  const categories = new Map();
  assert.equal(filterTopicPayload(payload, { title: ['抽奖'] }, categories), true);
  assert.equal(payload.topic_list.topics, rows);
  const raw = JSON.stringify(payload, null, 2);
  const preload = '  ' + JSON.stringify({ list: raw }, null, 2) + '\n';
  let remembered;
  assert.equal(filterPreloadedData(preload, {}, categories, (topics) => { remembered = topics; }), preload);
  assert.deepEqual(remembered, rows);
  const mixed = filterPreloadedData(JSON.stringify({ untouched: raw, other: JSON.stringify({
    topic_list: { topics: [{ id: 8, title: '抽奖' }] },
  }) }), { title: ['抽奖'] }, categories);
  assert.equal(JSON.parse(mixed).untouched, raw);
  const browser = createBrowser({ initialStored: [] });
  const xhr = new browser.FakeXHR();
  xhr.open('GET', '/latest.json');
  xhr.respond(raw);
  assert.equal(xhr.responseText, raw);
  assert.equal(xhr.response, raw);
  assert.equal(Object.hasOwn(xhr, 'responseText'), false);
  assert.equal(Object.hasOwn(xhr, 'response'), false);
  assert.match(browser.launcher.title, /已读取 1 条，已过滤 0 条/);
  browser.menuCommand();
  assert.equal(control(browser.drawer, 'tag-candidates').children[1].value, '工具');
  await addKeyword(browser, 'title', '普通');
  assert.equal(control(browser.drawer, 'status').textContent, '预计过滤 1 条');
});

test('显示新帖按请求发起时的列表归集，补帖响应不能接管排序或分页地址', async () => {
  const browser = createBrowser();
  const tag = '/tag/444-tag/444';
  const params = 'match_all_tags=true&tags%5B%5D=AI';
  browser.pageWindow.history.pushState({}, '', tag + '?order=created');
  const send = (url, topics, more) => {
    const xhr = new browser.FakeXHR();
    xhr.open('GET', url);
    xhr.respond({ topic_list: { topics, more_topics_url: more } });
    return JSON.parse(xhr.responseText).topic_list.topics;
  };
  const more = tag + '?page=1&' + params + '&order=created';
  send(tag + '.json?order=created', [{ id: 1, title: '原帖' }], more);
  const pending = new browser.FakeXHR();
  pending.open('GET', tag + '.json?topic_ids=1,2,3&' + params + '&order=created');
  browser.pageWindow.history.pushState({}, '', '/latest');
  pending.respond({ topic_list: { topics: [{ id: 1, title: '原帖' }, { id: 2, title: 'Alpha 新帖' }, { id: 3, title: '普通新帖' }], more_topics_url: '/latest?page=1' } });
  assert.match(browser.launcher.title, /尚未取得/);
  assert.deepEqual(JSON.parse(pending.responseText).topic_list.topics.map((t) => t.id), [1, 3]);
  browser.pageWindow.history.pushState({}, '', tag + '?order=created');
  assert.match(browser.launcher.title, /已读取 3 条，已过滤 1 条/);
  await browser.launcher.dispatch('click');
  assert.deepEqual(titles(control(browser.drawer, 'actual-list')), ['Alpha 新帖']);
  send(more.replace('/444?', '/444.json?'), [{ id: 4, title: '分页' }], null);
  assert.match(browser.launcher.title, /已读取 4 条，已过滤 1 条/);
  browser.pageWindow.history.pushState({}, '', tag + '?' + params + '&order=created');
  send(tag + '.json?' + params + '&order=created', [{ id: 5, title: 'Alpha 独立首屏' }], null);
  assert.match(browser.launcher.title, /已读取 1 条，已过滤 1 条/);
});

test('空列表按钮沿原生模型逐页加载，可重试，补帖和重复点击不改变分页，末页及可见列表收起', async () => {
  const browser = createBrowser();
  const urls = [];
  let finish, fail;
  const model = {
    topics: [], more_topics_url: '/latest?order=created&page=1', loadingMore: false,
    set(key, value) { this[key] = value; },
    loadMore() {
      this.loadingMore = true;
      urls.push(this.more_topics_url);
      const xhr = new browser.FakeXHR();
      xhr.open('GET', this.more_topics_url.replace('/latest?', '/latest.json?'));
      return new Promise((resolve, reject) => {
        fail = (error) => {
          xhr.respond({ topic_list: { topics: [{ id: 99, title: 'Alpha 失败数据' }], more_topics_url: '/latest?order=created&page=2' } }, 503);
          assert.equal(JSON.parse(xhr.responseText).topic_list.topics.length, 1);
          reject(error);
        };
        finish = (topics, next) => {
          xhr.respond({ topic_list: { topics, more_topics_url: next } });
          assert.ok(button()?.isConnected);
          this.topics.push(...JSON.parse(xhr.responseText).topic_list.topics);
          this.more_topics_url = next;
          this.loadingMore = false;
          resolve();
        };
      });
    },
  };
  const router = { currentRoute: { parent: { attributes: { list: model } } } };
  browser.pageWindow.Discourse = { __container__: { lookup: () => router } };
  browser.pageWindow.history.pushState({}, '', '/latest?order=created');
  const button = () => browser.toolbar.querySelector('.houmao-linux-do-topic-filter-continue');
  const first = new browser.FakeXHR();
  first.open('GET', '/latest.json?order=created');
  first.respond({ topic_list: { topics: [{ id: 1, title: 'Alpha 首屏' }], more_topics_url: model.more_topics_url } });
  assert.ok(button());
  assert.equal(urls.length, 0);
  const failed = button().dispatch('click');
  assert.equal(button().getAttribute('aria-disabled'), 'true');
  await button().dispatch('click');
  fail(new Error('分页失败'));
  await failed;
  assert.match(button().textContent, /重试/);
  assert.equal(button().getAttribute('aria-disabled'), 'false');
  assert.match(browser.launcher.title, /已读取 1 条，已过滤 1 条/);
  const retry = button().dispatch('click');
  finish([{ id: 2, title: 'Alpha 第二页' }], '/latest?order=created&page=2');
  await retry;
  const insert = new browser.FakeXHR();
  insert.open('GET', '/latest.json?topic_ids=3&order=created');
  insert.respond({ topic_list: { topics: [{ id: 3, title: 'Alpha 补帖' }], more_topics_url: null } });
  assert.ok(button());
  browser.pageWindow.history.pushState({}, '', '/top');
  assert.equal(button(), null);
  browser.pageWindow.history.pushState({}, '', '/latest?order=created');
  const next = button().dispatch('click');
  finish([{ id: 4, title: '终于可见' }], null);
  await next;
  assert.deepEqual(urls, ['/latest?order=created&page=1', '/latest?order=created&page=1', '/latest?order=created&page=2']);
  assert.equal(button(), null);
  assert.deepEqual(model.topics.map((topic) => topic.id), [4]);
  assert.match(browser.launcher.title, /已读取 4 条，已过滤 3 条/);
  first.open('GET', '/latest.json?order=created');
  first.respond({ topic_list: { topics: [{ id: 5, title: 'Alpha 末页' }], more_topics_url: null } });
  assert.equal(button(), null);
});

test('响应改写失败不会谎报已过滤', () => {
  const payload = { topic_list: { topics: [{ id: 1, title: 'Alpha' }] } };
  for (const locked of ['responseText', 'response']) {
    const browser = createBrowser();
    const xhr = new browser.FakeXHR();
    xhr.open('GET', '/latest.json');
    Object.defineProperty(xhr, locked, { configurable: false, value: JSON.stringify(payload) });
    xhr.respond(payload);
    assert.match(browser.launcher.title, /尚未取得/);
    assert.equal(xhr.responseText, JSON.stringify(payload));
    assert.equal(xhr.response, xhr.responseText);
  }
});

test('复用 XHR 时两种文本读取方式一致，文本、JSON 和普通响应各自按本次请求处理', () => {
  const browser = createBrowser();
  const xhr = new browser.FakeXHR();
  const list = (id) => ({ topic_list: { topics: [{ id, title: 'Alpha' }, { id: id + 1, title: '显示' }] } });
  xhr.open('GET', '/latest.json');
  xhr.respond(list(1));
  assert.deepEqual(JSON.parse(xhr.response).topic_list.topics.map((topic) => topic.id), [2]);
  assert.equal(xhr.responseText, xhr.response);
  xhr.open('GET', '/latest.json?page=1');
  assert.equal(xhr.responseText, '');
  assert.equal(xhr.response, '');
  xhr.responseType = 'text';
  xhr.respond(list(3));
  assert.deepEqual(JSON.parse(xhr.responseText).topic_list.topics.map((topic) => topic.id), [4]);
  assert.equal(xhr.responseText, xhr.response);
  xhr.open('GET', '/top.json');
  xhr.responseType = 'json';
  xhr.respond(list(5));
  assert.deepEqual(xhr.response.topic_list.topics.map((topic) => topic.id), [6]);
  assert.throws(() => xhr.responseText, { name: 'InvalidStateError' });
  assert.match(browser.launcher.title, /本页已读取 4 条，已过滤 2 条/);
  browser.pageWindow.history.pushState({}, '', '/top');
  assert.match(browser.launcher.title, /本页已读取 2 条，已过滤 1 条/);
  xhr.open('GET', '/ordinary');
  xhr.responseType = '';
  xhr.respond('普通文本');
  assert.equal(xhr.response, '普通文本');
  assert.equal(xhr.responseText, xhr.response);
  assert.equal(xhr.listeners.readystatechange.length, 1);
});

test('编辑的规则组一次批量写入，失败会保留原配置，新版本优先于旧键', async () => {
  const initialStored = [['keywords', 'alpha'], ['categoryKeywords', '旧类别'], ['tagKeywords', '旧标签']];
  const writes = [];
  const failed = createBrowser({ initialStored, writeValues: (values) => {
    writes.push(values);
    return Promise.reject(new Error('storage failed'));
  } });
  failed.menuCommand();
  for (const key of ['title', 'category', 'tag']) await removeKeywords(failed, key);
  await addKeyword(failed, 'title', 'beta');
  await addKeyword(failed, 'category', '新类别');
  await addKeyword(failed, 'tag', '新标签');
  await control(failed.drawer, 'save').dispatch('click');
  assert.equal(writes.length, 1);
  assert.deepEqual(Object.keys(writes[0]).map((key) => key.split(':').slice(0, 2).join(':')).sort(),
    ['ruleChange', 'ruleVersion:category', 'ruleVersion:tag', 'ruleVersion:title']);
  assert.deepEqual([...failed.stored], initialStored);
  const reloaded = createBrowser({ initialStored: [...failed.stored] });
  reloaded.menuCommand();
  assert.equal(control(reloaded.drawer, 'title-chips').textContent, 'alpha');
  assert.equal(control(reloaded.drawer, 'category-chips').textContent, '旧类别');
  assert.equal(control(reloaded.drawer, 'tag-chips').textContent, '旧标签');
  await removeKeywords(reloaded, 'title');
  await control(reloaded.drawer, 'save').dispatch('click');
  assert.deepEqual(persistedRules(reloaded.stored), {
    title: '', category: '旧类别', tag: '旧标签',
  });
  const migrated = createBrowser({ initialStored: [...reloaded.stored] });
  migrated.menuCommand();
  assert.equal(control(migrated.drawer, 'title-chips').textContent, '');
  assert.equal(control(migrated.drawer, 'category-chips').textContent, '旧类别');
  assert.equal(migrated.stored.get('keywords'), 'alpha');
});

test('类别候选展示层级，标签候选从本页原始帖子去重且随分页更新', async () => {
  const browser = createBrowser({ initialStored: [['keywords', '一']] });
  const preload = new browser.Element('script');
  browser.setPreload(preload);
  preload.textContent = JSON.stringify({
    site: { categories: [{ id: 1, name: '开发' }, { id: 2, name: '工具', parent_category_id: 1 }] },
    list: { topic_list: { topics: [{ id: 1, title: '一', tags: ['AI', { name: 'ai' }, { name: '工具' }], category_id: 2 }] } },
  });
  browser.observe();
  browser.menuCommand();
  const categories = control(browser.drawer, 'category-candidates');
  assert.deepEqual(categories.children.slice(1).map((option) => [option.value, option.textContent]), [
    ['开发', '开发 · 包含子类别'], ['工具', '开发 › 工具 · 包含子类别'],
  ]);
  control(browser.drawer, 'category-input').value = '工';
  await control(browser.drawer, 'category-input').dispatch('input');
  assert.deepEqual(categories.children.slice(1).map((option) => option.value), ['工具']);
  categories.value = '工具';
  await categories.dispatch('change');
  assert.equal(control(browser.drawer, 'category-chips').textContent, '工具');
  assert.equal(control(browser.drawer, 'category-input').value, '');
  const tags = control(browser.drawer, 'tag-candidates');
  assert.deepEqual(tags.children.slice(1).map((option) => option.value), ['AI', '工具']);
  tags.value = 'AI';
  await tags.dispatch('change');
  assert.equal(control(browser.drawer, 'tag-chips').textContent, 'AI');
  assert.deepEqual(tags.children.slice(1).map((option) => option.value), ['工具']);
  respondTopics(browser, [{ id: 2, title: '二', tags: ['新标签'] }], '/latest.json?page=1');
  assert.deepEqual(tags.children.slice(1).map((option) => option.value), ['工具', '新标签']);
  browser.pageWindow.history.pushState({}, '', '/top');
  assert.equal(tags.children.length, 1);
  assert.equal(tags.disabled, true);
  assert.equal(categories.children.length, 2);
});

test('单独返回的类别数据立即更新预览，重复类别不重绘，历史过滤原因保留', async () => {
  const browser = createBrowser({ initialStored: [['categoryKeywords', '父区']] });
  respondTopics(browser, [{ id: 7, title: '示例', category_id: 4 }]);
  browser.menuCommand();
  const candidates = control(browser.drawer, 'category-candidates');
  assert.equal(control(browser.drawer, 'status').textContent, '预计过滤 0 条');
  const categories = [{ id: 3, name: '父区' }, { id: 4, name: '子区', parent_category_id: 3 }];
  const xhr = new browser.FakeXHR();
  xhr.open('GET', '/categories.json');
  xhr.respond({ category_list: { categories } });
  assert.equal(control(browser.drawer, 'status').textContent, '预计过滤 1 条');
  assert.equal(control(browser.drawer, 'added-summary').textContent, '新增过滤 0 条');
  const child = candidates.children[1];
  assert.equal(child.textContent, '父区 › 子区 · 包含子类别');
  xhr.open('GET', '/categories.json');
  xhr.responseType = 'json';
  xhr.respond({ categories });
  assert.equal(candidates.children[1], child);
  xhr.open('GET', '/top.json');
  xhr.respond({ topic_list: { topics: [], categories: [{ id: 4, name: '独立区' }] } });
  assert.equal(control(browser.drawer, 'status').textContent, '预计过滤 0 条');
  assert.equal(candidates.children[1].value, '独立区');
  await control(browser.drawer, 'records-tab').dispatch('click');
  assert.equal(control(browser.drawer, 'actual-status').textContent, '本页已读取 1 条，已过滤 0 条');
});

test('只改标题保留候选节点，分页更新标签来源，切换列表使用各自标签', async () => {
  const browser = createBrowser({ initialStored: [] });
  const xhr = new browser.FakeXHR();
  xhr.open('GET', '/latest.json');
  xhr.respond({ categories: [{ id: 1, name: '工具' }], topic_list: { topics: [{ id: 1, title: '测试', tags: ['甲'] }] } });
  browser.menuCommand();
  const cats = control(browser.drawer, 'category-candidates');
  const tags = control(browser.drawer, 'tag-candidates');
  const cat = cats.children[1], tag = tags.children[1];
  const input = control(browser.drawer, 'title-input');
  input.value = '测试';
  await input.dispatch('input');
  assert.equal(cats.children[1], cat);
  assert.equal(tags.children[1], tag);
  assert.equal(control(browser.drawer, 'added-summary').textContent, '新增过滤 1 条');
  respondTopics(browser, [{ id: 1, title: '更新标题', tags: ['新标签'] }], '/latest.json?page=1');
  assert.equal(cats.children[1], cat);
  assert.deepEqual(tags.children.slice(1).map((option) => option.value), ['新标签']);
  assert.equal(control(browser.drawer, 'added-summary').textContent, '新增过滤 0 条');
  respondTopics(browser, [{ id: 2, title: '另一页', tags: ['乙'] }], '/top.json');
  browser.pageWindow.history.pushState({}, '', '/top');
  assert.deepEqual(tags.children.slice(1).map((option) => option.value), ['乙']);
  browser.pageWindow.history.pushState({}, '', '/latest');
  assert.deepEqual(tags.children.slice(1).map((option) => option.value), ['新标签']);
});

test('页面收到完整可见帖子，过滤记录、链接及历史标签候选使用独立快照', async () => {
  const browser = createBrowser({ initialStored: [['keywords', '抽奖']] });
  const hidden = { id: 1, title: '抽奖甲', slug: 'old', tags: [{ name: '历史标签', extra: {} }], extra: {} };
  const visible = { id: 2, title: '可见乙', tags: ['其他'], extra: { note: '站点字段' } };
  const passed = respondTopics(browser, [hidden, visible], '/latest.json', 'json').topic_list.topics;
  assert.equal(passed[0], visible);
  assert.equal(passed[0].extra.note, '站点字段');
  hidden.title = '被修改的原对象';
  hidden.slug = 'new';
  hidden.tags[0].name = '被修改的标签';
  browser.menuCommand();
  assert.equal(control(browser.drawer, 'status').textContent, '预计过滤 1 条');
  assert.deepEqual(control(browser.drawer, 'tag-candidates').children.slice(1).map((option) => option.value), ['历史标签', '其他']);
  await control(browser.drawer, 'records-tab').dispatch('click');
  const link = control(browser.drawer, 'actual-list').querySelector('a');
  assert.equal(link.textContent, '抽奖甲');
  assert.equal(link.href, '/t/old/1');
  const menu = await openRowMenu(browser, 'actual-list');
  await menu.children[1].dispatch('click');
  assert.equal(browser.stored.get('allowedTopic:1'), '抽奖甲');
  await control(browser.drawer, 'rules-tab').dispatch('click');
  assert.equal(control(browser.drawer, 'status').textContent, '预计过滤 0 条');
});

test('已有整份配置保存失败后，刷新继续使用上一份完整规则', async () => {
  const previous = { title: 'alpha', category: '旧类别', tag: '旧标签' };
  const browser = createBrowser({
    initialStored: [['filterRules', previous], ['keywords', '过时标题']],
    writeValues: () => Promise.reject(new Error('storage failed')),
  });
  browser.menuCommand();
  for (const key of ['title', 'category', 'tag']) {
    await removeKeywords(browser, key);
    await addKeyword(browser, key, '新规则');
  }
  await control(browser.drawer, 'save-refresh').dispatch('click');
  assert.deepEqual(browser.stored.get('filterRules'), previous);
  assert.equal(browser.reloadCount, 0);
  const next = createBrowser({ initialStored: [...browser.stored] });
  next.menuCommand();
  for (const key of ['title', 'category', 'tag']) {
    assert.equal(control(next.drawer, `${key}-chips`).textContent, previous[key]);
  }
});

test('变化预览对比同批原始帖子，尊重保留项，保存后基线更新而实际记录不变', async () => {
  const browser = createBrowser({ initialStored: [
    ['keywords', 'alpha'], ['allowedTopics', [{ id: '3', title: 'Beta 保留' }]],
  ] });
  respondTopics(browser, [
    { id: 1, title: 'Alpha' }, { id: 2, title: 'Beta' },
    { id: 3, title: 'Beta 保留' }, { id: 4, title: 'Alpha Beta' },
  ]);
  browser.menuCommand();
  assert.equal(control(browser.drawer, 'added-summary').textContent, '新增过滤 0 条');
  await removeKeywords(browser, 'title');
  control(browser.drawer, 'title-input').value = 'beta';
  await control(browser.drawer, 'title-input').dispatch('input');
  for (const name of ['added-list', 'restored-list', 'preview']) {
    assert.deepEqual(titles(control(browser.drawer, name)), []);
    await togglePreviewList(browser, name, true);
  }
  assert.deepEqual(titles(control(browser.drawer, 'added-list')), ['Beta']);
  assert.deepEqual(titles(control(browser.drawer, 'restored-list')), ['Alpha']);
  assert.deepEqual(titles(control(browser.drawer, 'preview')), ['Beta', 'Alpha Beta']);
  respondTopics(browser, [{ id: 5, title: 'Beta 新增' }], '/latest.json?page=1');
  assert.equal(control(browser.drawer, 'added-summary').textContent, '新增过滤 2 条');
  assert.deepEqual(titles(control(browser.drawer, 'added-list')), ['Beta', 'Beta 新增']);
  await togglePreviewList(browser, 'added-list', false);
  assert.deepEqual(titles(control(browser.drawer, 'added-list')), []);
  const preview = control(browser.drawer, 'preview');
  const replace = preview.replaceChildren.bind(preview);
  let draws = 0;
  preview.replaceChildren = (...children) => { draws += 1; replace(...children); };
  await control(browser.drawer, 'save').dispatch('click');
  assert.equal(draws, 1);
  assert.equal(control(browser.drawer, 'added-summary').textContent, '新增过滤 0 条');
  assert.equal(control(browser.drawer, 'restored-summary').textContent, '将恢复显示 0 条');
  await control(browser.drawer, 'records-tab').dispatch('click');
  assert.deepEqual(titles(control(browser.drawer, 'actual-list')), ['Alpha', 'Alpha Beta']);
});

test('首屏及连续分页全部过滤时保留后续链接，末页保留空终止标记', () => {
  const browser = createBrowser();
  const preload = new browser.Element('script');
  browser.setPreload(preload);
  preload.textContent = JSON.stringify({ list: { topic_list: {
    topics: [{ id: 1, title: 'Alpha 首屏' }], more_topics_url: '/latest?page=1',
  } } });
  browser.observe();
  const first = JSON.parse(preload.textContent).list.topic_list;
  assert.deepEqual(first.topics, []);
  assert.equal(first.more_topics_url, '/latest?page=1');
  for (const [page, type] of [[1, ''], [2, 'json'], [3, '']]) {
    const xhr = new browser.FakeXHR();
    xhr.responseType = type;
    xhr.open('GET', `/latest.json?page=${page}`);
    xhr.respond({ topic_list: {
      topics: [{ id: page + 1, title: 'Alpha 后续' }],
      more_topics_url: page === 3 ? null : `/latest?page=${page + 1}`,
    } });
    const list = (type === 'json' ? xhr.response : JSON.parse(xhr.responseText)).topic_list;
    assert.equal(list.topics.length, 0);
    assert.equal(list.more_topics_url, page === 3 ? null : `/latest?page=${page + 1}`);
  }
  assert.equal(browser.launcher.textContent, '过滤 4');
});

test('每个命中原因分别定位对应词条，保留其他草稿及待添加输入', async () => {
  const browser = createBrowser({ initialStored: [['keywords', 'alpha\n发布'], ['tagKeywords', 'AI'], ['categoryKeywords', '开发']] });
  const preload = new browser.Element('script');
  preload.textContent = JSON.stringify({ site: { categories: [{ id: 1, name: '开发' }] }, list: { topic_list: {
    topics: [{ id: 1, title: 'Alpha 发布', tags: ['ai'], category_id: 1 }],
  } } });
  browser.setPreload(preload); browser.observe();
  browser.menuCommand();
  control(browser.drawer, 'title-input').value = '未提交输入';
  await addKeyword(browser, 'tag', '草稿标签');
  for (const [key, keyword] of [['title', 'alpha'], ['title', '发布'], ['tag', 'AI'], ['category', '开发']]) {
    await control(browser.drawer, 'records-tab').dispatch('click');
    const reason = control(browser.drawer, 'actual-list').querySelectorAll('.houmao-linux-do-topic-filter-match-button')
      .find((button) => button.getAttribute('aria-label').endsWith(`：${keyword}`));
    await reason.dispatch('click');
    assert.equal(control(browser.drawer, 'rules-panel').hidden, false);
    const chip = control(browser.drawer, `${key}-chips`).querySelector('.houmao-linux-do-topic-filter-chip-located');
    assert.equal(chip.textContent, keyword);
    assert.equal(browser.document.activeElement, chip);
    assert.equal(chip.scrollOptions.block, 'nearest');
    assert.equal(control(browser.drawer, 'title-input').value, '未提交输入');
    assert.match(control(browser.drawer, 'tag-chips').textContent, /草稿标签/);
  }
  assert.equal(browser.stored.has('ruleChange'), false);
});

test('历史原因对应词条已删除时说明草稿状态，不自动加回；重开清除定位', async () => {
  const browser = createBrowser();
  respondTopics(browser, [{ id: 1, title: 'Alpha' }]);
  browser.menuCommand();
  await removeKeywords(browser, 'title');
  await control(browser.drawer, 'records-tab').dispatch('click');
  await control(browser.drawer, 'actual-list').querySelector('.houmao-linux-do-topic-filter-match-button').dispatch('click');
  assert.equal(control(browser.drawer, 'title-chips').children.length, 0);
  assert.match(control(browser.drawer, 'title-location').textContent, /已不在当前草稿/);
  assert.equal(browser.document.activeElement, control(browser.drawer, 'title-input'));
  assert.equal(control(browser.drawer, 'restored-summary').textContent, '将恢复显示 1 条');
  await control(browser.drawer, 'close').dispatch('click');
  browser.menuCommand();
  assert.equal(control(browser.drawer, 'title-location').hidden, true);
  assert.equal(control(browser.drawer, 'title-chips').textContent, 'alpha');
});

test('待刷新提示随缓存列表保留，后续分页与关闭侧栏不清除，新列表不误报', async () => {
  const browser = createBrowser();
  respondTopics(browser, [{ id: 1, title: 'Alpha 首页' }]);
  respondTopics(browser, [{ id: 2, title: 'Beta 类别' }], '/c/4/l/latest.json');
  browser.menuCommand();
  await addKeyword(browser, 'title', 'beta');
  await control(browser.drawer, 'save').dispatch('click');
  assert.equal(control(browser.drawer, 'pending-refresh').hidden, false);
  assert.match(browser.launcher.textContent, /待刷新/);
  const result = respondTopics(browser, [{ id: 3, title: 'Beta 分页' }], '/latest.json?page=1');
  assert.equal(result.topic_list.topics.length, 0);
  assert.equal(control(browser.drawer, 'pending-refresh').hidden, false);
  await control(browser.drawer, 'close').dispatch('click');
  await browser.launcher.dispatch('click');
  assert.equal(control(browser.drawer, 'pending-refresh').hidden, false);
  assert.equal(control(browser.drawer, 'notice').hidden, true);
  browser.pageWindow.history.pushState({}, '', '/c/develop/4');
  assert.match(browser.launcher.textContent, /待刷新/);
  respondTopics(browser, [{ id: 4, title: '新列表' }], '/top.json');
  browser.pageWindow.history.pushState({}, '', '/top');
  assert.equal(control(browser.drawer, 'pending-refresh').hidden, true);
  assert.doesNotMatch(browser.launcher.textContent, /待刷新/);
  browser.pageWindow.history.pushState({}, '', '/latest');
  await control(browser.drawer, 'refresh-list').dispatch('click');
  assert.equal(browser.reloadCount, 1);
  const reloaded = createBrowser({ initialStored: [...browser.stored] });
  respondTopics(reloaded, [{ id: 1, title: 'Alpha 首页' }]);
  await reloaded.launcher.dispatch('click');
  assert.equal(control(reloaded.drawer, 'pending-refresh').hidden, true);
});

test('相同规则及失败保存不产生待刷新提示，已有提示不会被失败保存清除', async () => {
  let fail = false;
  const browser = createBrowser({ writeValues: (values, stored) => {
    if (fail) throw new Error('storage failed');
    for (const [key, value] of Object.entries(values)) {
      stored.set(key, value);
    }
  } });
  respondTopics(browser, [{ id: 1, title: 'Alpha' }]);
  browser.menuCommand();
  await removeKeywords(browser, 'title'); await addKeyword(browser, 'title', 'ALPHA');
  await control(browser.drawer, 'save').dispatch('click');
  assert.equal(control(browser.drawer, 'pending-refresh').hidden, true);
  await addKeyword(browser, 'title', 'beta');
  fail = true;
  await control(browser.drawer, 'save').dispatch('click');
  assert.equal(control(browser.drawer, 'pending-refresh').hidden, true);
  fail = false;
  await control(browser.drawer, 'save').dispatch('click');
  assert.equal(control(browser.drawer, 'pending-refresh').hidden, false);
  fail = true;
  await addKeyword(browser, 'title', 'gamma');
  await control(browser.drawer, 'save').dispatch('click');
  assert.equal(control(browser.drawer, 'pending-refresh').hidden, false);
});
