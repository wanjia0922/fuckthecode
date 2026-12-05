/* 插件管理页交互逻辑。所有外部数据都通过 textContent 渲染，避免市场内容注入。 */
(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };

  function log(msg, kind) {
    var el = $('log');
    var line = document.createElement('div');
    line.className = kind || '';
    line.textContent = '[' + new Date().toLocaleTimeString() + '] ' + msg;
    el.appendChild(line);
    el.scrollTop = el.scrollHeight;
  }

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }

  // 扩展图标：优先用 VSIX 内的本地同源图标（由 SW 从 Cache Storage 提供），
  // 失败时退回市场跨源图标，再失败显示首字母占位，绝不留空白方块。
  function iconNode(e) {
    var wrap = el('div', 'em-item-icon-wrap');
    var initial = String(e.displayName || e.name || e.id || '?').trim().charAt(0).toUpperCase();
    wrap.appendChild(el('div', 'em-item-icon em-item-icon-fb', initial));
    if (e.icon) {
      var img = el('img', 'em-item-icon em-item-icon-img');
      img.alt = '';
      img.src = e.icon;
      img.onerror = function () {
        if (e.iconFallback && img.getAttribute('data-fallback') !== '1') {
          img.setAttribute('data-fallback', '1');
          img.src = e.iconFallback;
        } else if (img.parentNode) {
          img.parentNode.removeChild(img);
        }
      };
      wrap.appendChild(img);
    }
    return wrap;
  }

  // 扩展文件由 Service Worker 从 /__ftc_ext__/ 提供，安装前先确保它已接管页面。
  async function ensureSW() {
    if (!('serviceWorker' in navigator)) return false;
    try {
      await navigator.serviceWorker.ready;
      if (!navigator.serviceWorker.controller) {
        await new Promise(function (resolve) {
          var timer = setTimeout(resolve, 10000);
          navigator.serviceWorker.addEventListener('controllerchange', function () {
            clearTimeout(timer);
            resolve();
          }, { once: true });
        });
      }
    } catch (e) { /* 不阻断安装，下面给出提示 */ }
    var ok = !!navigator.serviceWorker.controller;
    if (!ok) log('Service Worker 尚未接管页面，安装的扩展可能不生效，请刷新后重试', 'warn');
    return ok;
  }

  function setStatus(html) {
    // 只接受本文件构造的富文本，市场数据一律走 textContent
    $('status').innerHTML = html;
  }

  function installedIds() {
    return FTCExt.list().map(function (e) { return e.id; });
  }

  function updateStatus() {
    var list = FTCExt.list();
    var m = FTCExt.getMarket();
    var ds = typeof DecompressionStream !== 'undefined';
    var sw = ('serviceWorker' in navigator && navigator.serviceWorker.controller) ? '已激活' : '待激活';
    setStatus(
      '线上市场：<b>' + escapeHtml(m.name) + '</b>　·　已安装：<b>' + list.length + '</b> 个' +
      '　·　Service Worker：' + sw +
      (ds ? '' : '　·　<span class="warn">浏览器不支持 DecompressionStream，无法解包 VSIX（需 Chrome / Edge 103+）</span>')
    );
    $('count').textContent = String(list.length);
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  // ------------------------------------------------------------ 线上市场

  function resultCard(item) {
    var box = el('div', 'em-item');
    box.appendChild(iconNode(item));

    var body = el('div', 'em-item-body');
    var title = el('div', 'em-item-title', item.displayName);
    title.appendChild(el('span', 'ver', item.version ? 'v' + item.version : ''));
    body.appendChild(title);
    body.appendChild(el('div', 'em-item-id', item.id));
    if (item.description) body.appendChild(el('div', 'em-item-desc', item.description));
    box.appendChild(body);

    var actions = el('div', 'em-item-actions');
    var already = installedIds().indexOf(item.id) >= 0;
    var btn = el('button', 'primary', already ? '重新安装' : '安装');
    btn.type = 'button';
    btn.onclick = async function () {
      await ensureSW();
      btn.disabled = true;
      btn.textContent = '下载中…';
      log('下载 VSIX: ' + item.id + (item.version ? ' v' + item.version : ''));
      try {
        var r = await FTCExt.installFromMarket(item);
        log('安装成功: ' + r.id + '（' + r.fileCount + ' 个文件）', 'ok');
        if (r.webReady) log('Web 兼容：' + r.webReason, 'ok');
        else log('兼容性提示：' + r.webReason, 'warn');
        log('请重新打开 VS Code Web，扩展会在启动时注册', 'ok');
        btn.textContent = '已安装 ✓';
        updateStatus();
        renderInstalled();
      } catch (e) {
        log('安装失败: ' + e.message, 'err');
        btn.disabled = false;
        btn.textContent = '重试';
      }
    };
    actions.appendChild(btn);
    if (item.url) {
      var link = el('a', 'em-link', '市场页面 ↗');
      link.href = item.url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      actions.appendChild(link);
    }
    box.appendChild(actions);
    return box;
  }

  async function doSearch(q) {
    var box = $('results');
    box.textContent = '';
    box.appendChild(el('div', 'em-empty', '正在查询线上市场…'));
    $('searchBtn').disabled = true;
    try {
      var items = await FTCExt.search(q, 20);
      box.textContent = '';
      if (!items.length) {
        box.appendChild(el('div', 'em-empty', '没有找到匹配的扩展，换个关键词试试。'));
        return;
      }
      log('市场返回 ' + items.length + ' 个结果' + (q ? '（关键词 ' + q + '）' : ''));
      items.forEach(function (it) { box.appendChild(resultCard(it)); });
    } catch (e) {
      box.textContent = '';
      box.appendChild(el('div', 'em-empty', '查询失败：' + e.message));
      log('市场查询失败: ' + e.message, 'err');
    } finally {
      $('searchBtn').disabled = false;
    }
  }

  // ----------------------------------------------------------- 本地 VSIX

  async function handleFile(file) {
    if (!file) return;
    await ensureSW();
    log('读取本地 VSIX: ' + file.name + '（' + (file.size / 1024).toFixed(0) + ' KB）');
    try {
      var r = await FTCExt.installFromFile(file);
      log('安装成功: ' + r.id + '（' + r.fileCount + ' 个文件）', 'ok');
      if (r.webReady) log('Web 兼容：' + r.webReason, 'ok');
      else log('兼容性提示：' + r.webReason, 'warn');
      log('请重新打开 VS Code Web，扩展会在启动时注册', 'ok');
      updateStatus();
      renderInstalled();
      switchTab('installed');
    } catch (e) {
      log('本地 VSIX 安装失败: ' + e.message, 'err');
    } finally {
      $('file').value = '';
    }
  }

  // -------------------------------------------------------------- 已安装

  function renderInstalled() {
    var box = $('installed');
    var list = FTCExt.list();
    box.textContent = '';
    if (!list.length) {
      box.appendChild(el('div', 'em-empty', '还没有安装任何扩展。到「线上市场」搜索，或上传本地 .vsix 文件。'));
      updateStatus();
      return;
    }
    list.forEach(function (e) {
      var row = el('div', 'em-item');
      row.appendChild(iconNode(e));

      var body = el('div', 'em-item-body');
      var title = el('div', 'em-item-title', e.displayName);
      title.appendChild(el('span', 'ver', e.version ? 'v' + e.version : ''));
      body.appendChild(title);
      body.appendChild(el('div', 'em-item-id', e.id));
      body.appendChild(el('div', 'em-item-meta ' + (e.webReady ? 'em-tag-ok' : 'em-tag-warn'),
        (e.webReady ? '✓ Web 可用' : '⚠ 可能无法运行') + ' · ' + e.webReason));
      body.appendChild(el('div', 'em-item-meta', '来源：' + e.source + ' · 文件 ' + e.fileCount + ' 个'));
      row.appendChild(body);

      var actions = el('div', 'em-item-actions');
      var del = el('button', 'ghost', '卸载');
      del.type = 'button';
      del.onclick = async function () {
        del.disabled = true;
        try {
          await FTCExt.uninstall(e.id);
          log('已卸载 ' + e.id, 'ok');
          renderInstalled();
        } catch (err) {
          log('卸载失败: ' + err.message, 'err');
          del.disabled = false;
        }
      };
      actions.appendChild(del);
      row.appendChild(actions);
      box.appendChild(row);
    });
    updateStatus();
  }

  // ------------------------------------------------------------------ UI

  function switchTab(name) {
    ['market', 'local', 'installed'].forEach(function (n) {
      $('tab-' + n).hidden = n !== name;
    });
    Array.prototype.forEach.call($('tabs').children, function (b) {
      b.classList.toggle('active', b.getAttribute('data-tab') === name);
    });
    if (name === 'installed') renderInstalled();
  }

  async function init() {
    // 市场源可以在 config.json 的 extensionMarketplace 中覆盖
    try {
      var res = await fetch('./config.json', { cache: 'no-cache' });
      if (res.ok) FTCExt.configure(await res.json());
    } catch (e) {
      log('未读到 config.json，使用默认市场源', 'warn');
    }

    // 老版本安装器把 %xxx% NLS 占位符和跨源图标写进了清单，这里就地补全，
    // 用户不用卸载重装，已装插件的名称和图标就会变正常。
    try {
      var n = await FTCExt.repairMetadata();
      if (n) log('已补全 ' + n + ' 个已安装扩展的名称与图标', 'ok');
    } catch (e) {
      log('补全已安装扩展元数据失败: ' + e.message, 'warn');
    }

    var m = FTCExt.getMarket();
    $('marketNote').textContent =
      '市场源：' + m.name + '（' + m.note + '）。微软官方市场受其 CDN 的 Origin 白名单限制，' +
      '自建域名下浏览器无法直连下载 VSIX，因此实际安装走 Open VSX；' +
      'VS Code 内置扩展视图仍使用微软官方市场浏览列表。';

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('./sw.js').then(function () {
        log('Service Worker 已注册');
        setTimeout(updateStatus, 400);
      }).catch(function (e) {
        log('Service Worker 注册失败: ' + e.message, 'warn');
      });
      navigator.serviceWorker.addEventListener('controllerchange', updateStatus);
    }

    $('tabs').addEventListener('click', function (ev) {
      var b = ev.target.closest('button[data-tab]');
      if (b) switchTab(b.getAttribute('data-tab'));
    });
    $('searchBtn').addEventListener('click', function () { doSearch($('q').value.trim()); });
    $('q').addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter') doSearch($('q').value.trim());
    });
    $('chips').addEventListener('click', function (ev) {
      var b = ev.target.closest('button[data-q]');
      if (!b) return;
      var q = b.getAttribute('data-q');
      $('q').value = q;
      doSearch(q);
    });
    $('refreshBtn').addEventListener('click', renderInstalled);

    $('file').addEventListener('change', function (ev) { handleFile(ev.target.files[0]); });
    var drop = $('drop');
    ['dragenter', 'dragover'].forEach(function (t) {
      drop.addEventListener(t, function (ev) { ev.preventDefault(); drop.classList.add('drag'); });
    });
    ['dragleave', 'drop'].forEach(function (t) {
      drop.addEventListener(t, function (ev) { ev.preventDefault(); drop.classList.remove('drag'); });
    });
    drop.addEventListener('drop', function (ev) {
      if (ev.dataTransfer && ev.dataTransfer.files[0]) handleFile(ev.dataTransfer.files[0]);
    });
    drop.addEventListener('click', function (ev) {
      if (ev.target.tagName !== 'INPUT') $('file').click();
    });

    updateStatus();
    renderInstalled();
    log('插件管理就绪');
    // 初始拉一批结果，空关键词时 Open VSX 返回热门扩展
    doSearch('');
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
