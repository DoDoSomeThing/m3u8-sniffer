// content.js — 頁內浮動面板（P2）。只在頂層頁畫 UI；iframe 不畫，嗅探由 background 全域負責。
// 下載一律 sendMessage 給 background 轉發，避開 https 頁 fetch http 的 mixed-content。
console.log("[m3u8-ext] content injected @", location.href, "top=", window.top === window);
if (window.top === window) {
  (function () {
    const host = document.createElement("div");
    host.id = "__m3u8_sniffer_host";
    host.style.cssText = "position:fixed;z-index:2147483647;top:0;left:0;width:0;height:0;";
    const shadow = host.attachShadow({ mode: "open" });
    (document.body || document.documentElement).appendChild(host);

    shadow.innerHTML = `
<style>
  .pill { position: fixed; right: 20px; top: 20px; width: 44px; height: 44px; border-radius: 50%;
    display: flex; align-items: center; justify-content: center; color: #fff; cursor: pointer; user-select: none;
    background: linear-gradient(135deg,#6366f1,#8b5cf6); box-shadow: 0 4px 16px rgba(139,92,246,.5);
    transition: transform .12s, box-shadow .12s; }
  .pill:hover { transform: scale(1.08); box-shadow: 0 6px 22px rgba(139,92,246,.6); }
  .pill.active { animation: pulse 2s infinite; }
  @keyframes pulse { 0%,100%{box-shadow:0 4px 16px rgba(139,92,246,.5)} 50%{box-shadow:0 4px 26px rgba(239,68,68,.7)} }
  .badge { position: absolute; top: -4px; right: -4px; min-width: 18px; height: 18px; padding: 0 4px;
    border-radius: 9px; background: #ef4444; color: #fff; font: 700 11px/18px sans-serif; text-align: center; }
  .badge[hidden] { display: none; }
  .panel { position: fixed; right: 20px; bottom: 74px; width: 380px; max-height: 70vh; overflow: hidden;
    display: none; flex-direction: column; background: rgba(20,20,28,.86); backdrop-filter: blur(18px);
    border: 1px solid rgba(255,255,255,.12); border-radius: 14px; box-shadow: 0 12px 48px rgba(0,0,0,.5);
    color: #e5e7eb; font: 13px/1.5 -apple-system,"Segoe UI",sans-serif; }
  .panel.open { display: flex; }
  .head { display: flex; align-items: center; gap: 8px; padding: 10px 12px; border-bottom: 1px solid rgba(255,255,255,.1); }
  .head b { flex: 1; font-size: 13px; }
  .head .x { cursor: pointer; opacity: .7; padding: 0 4px; }
  .manual { display: flex; gap: 6px; padding: 10px 12px; }
  .mInput { flex: 1; background: rgba(0,0,0,.3); border: 1px solid rgba(255,255,255,.12); border-radius: 8px;
    color: #e5e7eb; padding: 6px 9px; font-size: 12px; outline: none; }
  .mInput:focus { border-color: #8b5cf6; }
  .mBtn { border: none; border-radius: 8px; padding: 0 12px; font-size: 12px; font-weight: 600; cursor: pointer;
    color: #fff; background: linear-gradient(135deg,#6366f1,#8b5cf6); }
  .list { overflow-y: auto; padding: 0 12px 12px; display: flex; flex-direction: column; gap: 6px; }
  .list::-webkit-scrollbar { width: 7px; } .list::-webkit-scrollbar-thumb { background: rgba(255,255,255,.18); border-radius: 4px; }
  .empty { padding: 18px; text-align: center; opacity: .55; }
  .item { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; padding: 8px; border-radius: 9px; background: rgba(255,255,255,.05); }
  .item:hover { background: rgba(255,255,255,.09); }
  .tag { padding: 2px 7px; border-radius: 6px; font-size: 11px; font-weight: 700; background: rgba(139,92,246,.25); color: #c4b5fd; }
  .url { flex: 1 1 100%; word-break: break-all; font-size: 11px; opacity: .8; }
  .warn { flex: 1 1 100%; font-size: 11px; color: #fcd34d; background: rgba(252,211,77,.1); border-radius: 6px; padding: 4px 7px; }
  .btn { border: none; border-radius: 6px; padding: 4px 9px; font-size: 12px; cursor: pointer; color: #fff; background: rgba(255,255,255,.14); }
  .btn:hover { background: rgba(255,255,255,.26); }
  .btn.dl { background: linear-gradient(135deg,#6366f1,#8b5cf6); }
  .cardDl { position: fixed; border: none; border-radius: 8px; padding: 6px 12px; font: 600 13px sans-serif; color: #fff; background: #6d4df2; cursor: pointer; }
  .cardDl[hidden] { display: none; }
  .pageCta { display: flex; flex-direction: column; gap: 6px; padding: 10px; margin-bottom: 8px;
    border-radius: 10px; background: rgba(139,92,246,.14); border: 1px solid rgba(139,92,246,.35); }
  .pageCta .go { border: none; border-radius: 8px; padding: 9px 12px; font-size: 13px; font-weight: 700; cursor: pointer;
    color: #fff; background: linear-gradient(135deg,#6366f1,#8b5cf6); }
  .pageCta .go:hover { filter: brightness(1.1); }
  .pageCta .hint { font-size: 11px; color: #fcd34d; }
  details.adv { border-radius: 8px; background: rgba(255,255,255,.04); }
  details.adv > summary { cursor: pointer; padding: 7px 10px; font-size: 12px; opacity: .72; list-style: none; }
  details.adv > summary::-webkit-details-marker { display: none; }
  details.adv[open] > summary { opacity: .95; }
  .advBody { display: flex; flex-direction: column; gap: 6px; padding: 0 8px 8px; }
  .toast { padding: 0 12px 8px; font-size: 11px; min-height: 14px; color: #86efac; }
  .foot { display: flex; gap: 6px; padding: 8px 12px; border-top: 1px solid rgba(255,255,255,.1); }
  .foot .ft { flex: 1; border: none; border-radius: 8px; padding: 6px; font-size: 12px; cursor: pointer; color: #fff; background: rgba(255,255,255,.14); }
  .foot .ft:hover { background: rgba(255,255,255,.26); }
</style>
<div class="pill" title="M3U8 嗅探"><svg viewBox="0 0 24 24" width="20" height="20"><path fill="currentColor" d="M8 5v14l11-7z"/></svg><span class="badge" hidden>0</span></div>
<div class="panel">
  <div class="head"><b>M3U8 嗅探</b><span class="x" title="關閉">✕</span></div>
  <div class="manual"><input class="mInput" placeholder="貼 m3u8 網址手動下載（自動漏抓時用）"><button class="mBtn">加入</button><button class="mBtn pg" title="把這個網頁的網址直接交給 yt-dlp 解析下載（X/YouTube 等支援站最穩）">本頁</button></div>
  <div class="toast"></div>
  <div class="list"><div class="empty">尚未嗅到 m3u8</div></div>
  <div class="foot"><button class="ft rf">重新整理</button><button class="ft cl">清空</button></div>
</div>`;

    const $ = (s) => shadow.querySelector(s);
    const pill = $(".pill"), badge = $(".badge"), panel = $(".panel");
    const list = $(".list"), mInput = $(".mInput"), toastEl = $(".toast");
    let open = false;

    function toast(msg, color) {
      toastEl.textContent = msg; toastEl.style.color = color || "#86efac";
      clearTimeout(toast._t); toast._t = setTimeout(() => (toastEl.textContent = ""), 2500);
    }

    function msg(m) {
      return new Promise((res) => {
        // 擴充重載後舊分頁 context 失效 → chrome.runtime 變 undefined，靜默略過
        if (!chrome.runtime?.id) return res({});
        try {
          chrome.runtime.sendMessage(m, (r) => { void chrome.runtime.lastError; res(r || {}); });
        } catch { res({}); }
      });
    }
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

    // 檔名 = 網頁標題(劇名)，砍「 - 站名 / | 站名」後綴 + 清非法字元
    function pageTitleName() {
      let t = (document.title || "").split(" - ")[0].split(" | ")[0].split("｜")[0];
      return t.replace(/[\\/:*?"<>|]+/g, "_").replace(/\s+/g, " ").trim();
    }

    // 偵測自己跑在哪個瀏覽器 → App 開對應瀏覽器的視窗（不然永遠開 Chrome）
    // Brave 防指紋會把 brands/UA 偽裝成 Chrome → 只能靠它專屬的 navigator.brave 認
    function browserTag() {
      if (navigator.brave?.isBrave) return "brave";
      const brands = (navigator.userAgentData?.brands || []).map((b) => b.brand.toLowerCase()).join(" ");
      const ua = navigator.userAgent;
      if (brands.includes("edge") || / Edg\//.test(ua)) return "edge";
      if (brands.includes("opera") || / OPR\//.test(ua)) return "opera";
      if (brands.includes("vivaldi") || /Vivaldi/.test(ua)) return "vivaldi";
      return "chrome";
    }

    // 觸發 videodl:// 協定喚起 App。用 <a> 點擊(top-level + 沿用使用者手勢)。
    // 不用隱藏 iframe：新版 Chrome 會「靜默」擋掉 iframe 發的外部協定(連「要開啟 App?」框都不跳)。
    // 外部協定被 Chrome 攔截處理，不會真的把當前頁導走。
    function openScheme(url, referer, name) {
      const qs = new URLSearchParams({ url, referer: referer || "", name: name || "", browser: browserTag() }).toString();
      const a = document.createElement("a");
      a.href = "videodl://download?" + qs;
      a.style.display = "none";
      document.body.appendChild(a);
      a.click();
      setTimeout(() => a.remove(), 1500);
    }

    // 下載：一律用 videodl:// 喚起 App → App 會「送下載 + 把影片下載器視窗帶到最前」。
    // 不管 App 本來開沒開都走這條，確保按下載一定跳到影片下載器。
    // 抖音/TikTok 等要 cookie 的站：yt-dlp 讀不到 Chrome cookie DB（開著鎖／App-Bound 加密）→
    // 改由擴充用 chrome.cookies API 讀好推給 server，server 下載時用 --cookies 檔。
    function cookieGated(url) {
      try {
        const h = new URL(url).hostname;
        return /(^|\.)(douyin|tiktok|instagram|facebook|twitter|x)\.com$/i.test(h) || /(^|\.)fb\.watch$/i.test(h);
      } catch { return false; }
    }

    async function startDownload(r) {
      const referer = r.referer || location.href;
      const name = r.name || pageTitleName(); // 檔名優先劇名，空的讓 yt-dlp 抓標題
      if (cookieGated(r.url)) await msg({ type: "pushCookies", url: r.url }); // 先把該站 cookie 推給 server
      openScheme(r.url, referer, name);
      toast("開啟影片下載器…", "#fcd34d");
      for (let i = 0; i < 20; i++) { // 20s：涵蓋首次啟 server 較慢的情況
        await sleep(1000);
        if ((await msg({ type: "ping" })).up) { toast("下載中 → 影片下載器"); return; }
      }
      toast("App 沒回應，請確認已安裝「影片下載器」", "#fca5a5");
    }

    async function refresh() {
      const { list: items = [] } = await msg({ type: "getResources" });
      const n = items.length;
      badge.textContent = n; badge.hidden = n === 0;
      pill.classList.toggle("active", n > 0);
      if (!open) return;
      list.innerHTML = "";

      // 本頁下載一律置頂：yt-dlp 支援 1800+ 站，先讓它用整頁網址找真片源合軌，
      // 嗅到的分軌只是 fallback（碎片/偽裝/音畫分離常不是真片源）。
      const prefer = preferPage(); // 主流站(音畫分離)：分軌是雜訊 → 摺疊；長尾站：分軌可能是正解 → 直接顯示
      const cta = document.createElement("div");
      cta.className = "pageCta";
      cta.innerHTML = `<button class="go">⬇ 本頁下載（推薦）</button><div class="hint">${
        prefer ? "此站音畫分離／需合軌，直接下嗅到的分軌常只有音檔或無聲"
               : "先試本頁（yt-dlp 支援 1800+ 站）；下不動再用下方嗅到的分軌"
      }</div>`;
      cta.querySelector(".go").onclick = downloadPage;
      list.append(cta);

      let target = list; // 分軌 items 的容器
      if (!n) {
        // 沒嗅到分軌：本頁鈕仍在，只提示無分軌
        const e = document.createElement("div"); e.className = "empty";
        e.textContent = prefer ? "（此站走本頁下載即可）" : "尚未嗅到 m3u8 分軌";
        list.append(e);
        return;
      }
      if (prefer) {
        // 主流站：分軌收進折疊區防手滑
        const det = document.createElement("details"); det.className = "adv";
        det.innerHTML = `<summary>嗅到的分軌 ${n} 條（進階，通常不用）</summary><div class="advBody"></div>`;
        list.append(det);
        target = det.querySelector(".advBody");
      }
      items.slice().reverse().forEach((r) => {
        const it = document.createElement("div"); it.className = "item";
        const tag = (r.type || "video").toUpperCase() + (r.masked ? "·偽裝" : (r.manual ? "·手動" : ""));
        const warn = r.needsInPage ? '<div class="warn">⚠ 此站疑 CF 鎖，外部下載可能失敗，建議用頁內下載鈕</div>' : "";
        it.innerHTML = `<span class="tag">${tag}</span><button class="btn dl">下載</button><button class="btn cp">複製</button><div class="url"></div>${warn}`;
        it.querySelector(".url").textContent = r.url;
        it.querySelector(".dl").onclick = () => {
          // 主流站直下分軌攔一下：避免手滑拿到音檔/無聲/浮水印（正解是「本頁」）
          if (prefer && !confirm("此站建議用「本頁下載」。\n直接下嗅到的分軌常只有音檔／無聲／浮水印。\n\n仍要直接下載這條？")) return;
          startDownload(r);
        };
        // hover 清單項 → 在頁面框選對應影片（怕影片多/廣告多下載錯）
        it.addEventListener("mouseenter", () => msg({ type: "highlight", url: r.url }));
        it.addEventListener("mouseleave", () => msg({ type: "highlight", url: null }));
        it.querySelector(".cp").onclick = async () => { await navigator.clipboard.writeText(r.url); toast("已複製"); };
        target.append(it);
      });
    }

    $(".mBtn").onclick = async () => {
      const url = mInput.value.trim();
      if (!/^https?:\/\//i.test(url)) { toast("要 http 開頭的網址", "#fca5a5"); return; }
      await msg({ type: "addManual", url, referer: location.href });
      mInput.value = "";
      refresh();
    };
    mInput.addEventListener("keydown", (e) => { if (e.key === "Enter") $(".mBtn").click(); });

    // 主流支援站：yt-dlp 有專屬 extractor，走「本頁」合軌才對；嗅到的分軌直下常是
    // 音檔／無聲／浮水印／切片。這些站把「本頁」設主鈕、分軌摺疊，防手滑。
    function preferPage() {
      const h = location.hostname;
      return /(^|\.)(douyin|tiktok|youtube|bilibili|instagram|facebook|twitter|x)\.com$/i.test(h)
          || /(^|\.)(youtu\.be|b23\.tv|fb\.watch)$/i.test(h);
    }

    // 某些站觀看頁網址 yt-dlp 抽取器不認 → 正規化成它吃得下的形式。
    // 抖音精選是彈窗式 /jingxuan?modal_id=<id>（feed 頁），yt-dlp 只認 /video/<id>；
    // 不轉的話「本頁」會 Unsupported URL。抖音分軌(音/畫分離)直下只會拿到音檔，故一律走觀看頁合軌。
    function canonicalPageUrl(href) {
      try {
        const u = new URL(href);
        if (/(^|\.)douyin\.com$/i.test(u.hostname)) {
          // 單支頁看網址；feed/彈窗先看畫面上那支（往下滑時 modal_id 可能沒跟著換），再看 modal_id
          const id = (u.pathname.match(/\/video\/(\d+)/) || [])[1] || activeDouyinId() || u.searchParams.get("modal_id");
          return id ? `https://www.douyin.com/video/${id}` : ""; // 抖音一定要有影片 id，沒有回空 → 上層擋下
        }
        // TikTok：推薦頁/追蹤中/搜尋的網址沒有影片 id → 從 DOM 找畫面上那支（vm./vt. 短網址與單支頁照原樣）
        if (/^(www\.|m\.)?tiktok\.com$/i.test(u.hostname) && !/\/(video|photo)\/\d+|^\/t\//.test(u.pathname)) {
          const id = activeTiktokId();
          return id ? `https://www.tiktok.com/@_/video/${id}` : ""; // 帳號不影響解析，yt-dlp 只看 id
        }
      } catch {}
      return href;
    }

    // 抖音 feed/彈窗：正在看的那支，外層標 data-e2e="feed-active-video" + data-e2e-vid。
    // 精選卡片牆沒有「正在看」的影片 → 回空（不亂猜），改用卡片上的「⬇ 下載」鈕。
    function activeDouyinId() {
      return document.querySelector('[data-e2e="feed-active-video"][data-e2e-vid]')?.dataset.e2eVid || "";
    }

    // TikTok feed：挑畫面上露出面積最大的 <video>（不看是否播放中，暫停時也要抓對），
    // 往上找播放器外層 id="xgwrapper-<n>-<影片id>"，或該卡片內的 /video/<id> 連結。
    // 找不到就回空，不猜別支（抓錯影片比提示更糟）。
    function activeTiktokId() {
      const shown = (v) => {
        const r = v.getBoundingClientRect();
        return Math.max(0, Math.min(r.right, innerWidth) - Math.max(r.left, 0))
             * Math.max(0, Math.min(r.bottom, innerHeight) - Math.max(r.top, 0));
      };
      const top = [...document.querySelectorAll("video")].map((v) => [shown(v), v])
        .filter(([a]) => a > 0).sort((a, b) => b[0] - a[0])[0];
      for (let el = top && top[1], hop = 0; el && el !== document.body && hop < 12; hop++, el = el.parentElement) {
        const m = (el.id || "").match(/^xgwrapper-\d+-(\d+)$/);
        if (m) return m[1];
        const ids = new Set([...el.querySelectorAll('a[href*="/video/"]')]
          .map((a) => (a.getAttribute("href").match(/\/video\/(\d+)/) || [])[1]).filter(Boolean));
        if (ids.size === 1) return [...ids][0];
        if (ids.size > 1) return ""; // 已經爬到含多支影片的容器，分不出是哪支
      }
      return "";
    }

    // 抖音：向 douyin.js 要畫面上那支的影片直連（yt-dlp 抖音解析常壞，不靠它）。要不到回 null。
    function douyinDirect(id) {
      let got = null;
      const on = (e) => { try { got = JSON.parse(e.detail); } catch {} };
      document.addEventListener("vdl-douyin-answer", on);
      document.dispatchEvent(new CustomEvent("vdl-douyin-ask", { detail: id })); // 同步，回來時 got 已填好
      document.removeEventListener("vdl-douyin-answer", on);
      if (!got || !/^https:\/\//.test(got.url || "")) return null;
      return { url: got.url, referer: "https://www.douyin.com/", name: (got.title || "抖音") + "_" + id };
    }

    // 「本頁」實際要送下載的東西：{ url, referer, name }；認不出是哪支回 null。
    // feed 頁的分頁標題是站名，每支都同名會互相蓋檔 → 檔名一律帶影片 id。
    function pageTarget() {
      const url = canonicalPageUrl(location.href);
      if (!url) return null;
      const dy = url.match(/douyin\.com\/video\/(\d+)/);
      if (dy) return douyinDirect(dy[1]) || { url, referer: "", name: "抖音_" + dy[1] };
      const tt = url.match(/tiktok\.com\/@_\/video\/(\d+)/);
      return { url, referer: "", name: tt ? "TikTok_" + tt[1] : "" };
    }

    // 抖音精選卡片牆：滑到卡片上就在左上角浮出「⬇ 下載」，指哪支下哪支
    if (/(^|\.)douyin\.com$/i.test(location.hostname)) {
      const btn = document.createElement("button");
      btn.className = "cardDl"; btn.textContent = "⬇ 下載"; btn.hidden = true;
      shadow.append(btn);
      let card = null;
      const hide = () => { btn.hidden = true; card = null; };
      document.addEventListener("mouseover", (e) => {
        if (e.target === host) return; // 滑到鈕本身，別收起
        const c = e.target.closest?.("[data-aweme-id]");
        if (!c || !/^\d+$/.test(c.dataset.awemeId)) return hide();
        card = c;
        const r = c.getBoundingClientRect();
        btn.style.left = Math.max(0, r.left) + 8 + "px"; btn.style.top = Math.max(0, r.top) + 8 + "px";
        btn.hidden = false;
      }, true);
      addEventListener("scroll", hide, true); // 卡片捲走，鈕不能留在原地指到別支
      btn.onclick = () => {
        if (!card) return;
        const id = card.dataset.awemeId;
        startDownload(douyinDirect(id) || { url: `https://www.douyin.com/video/${id}`, referer: "", name: "抖音_" + id });
      };
    }

    // 工具列 popup 看不到頁面 DOM → 向這裡問「本頁」該下哪個網址
    chrome.runtime.onMessage.addListener((m, _s, reply) => {
      if (m?.type !== "pageTarget") return;
      reply(pageTarget() || { url: "" });
    });

    // 「本頁」：整頁網址交給 yt-dlp 直解（X/YouTube/抖音等 1800+ 支援站最穩，不用跟切片捉迷藏）
    function downloadPage() {
      const target = pageTarget();
      if (!target) { // 抖音/TikTok feed 沒鎖定影片
        toast("這頁認不出是哪支影片：抖音精選請把滑鼠移到影片上按「⬇ 下載」，其他頁先點進那支", "#fca5a5");
        return;
      }
      startDownload(target);
    }
    $(".pg").onclick = downloadPage;

    // ── 藥丸拖曳 + 位置記憶（8）──
    function setPillPos(left, top) {
      // 夾在視窗內，藥丸不超出邊界
      left = Math.max(8, Math.min(innerWidth - 52, left));
      top = Math.max(8, Math.min(innerHeight - 52, top));
      pill.style.left = left + "px"; pill.style.top = top + "px";
      pill.style.right = "auto"; pill.style.bottom = "auto";
    }
    function placePanel() {
      const r = pill.getBoundingClientRect();
      // 水平：面板靠齊藥丸、夾在視窗內
      panel.style.left = Math.max(10, Math.min(r.left + r.width - 380, innerWidth - 390)) + "px";
      panel.style.right = "auto";
      // 垂直：預設開在藥丸下方；下方空間不足才往上
      const belowRoom = innerHeight - r.bottom;
      if (belowRoom > 240) {
        panel.style.top = (r.bottom + 8) + "px"; panel.style.bottom = "auto";
      } else {
        panel.style.bottom = (innerHeight - r.top + 8) + "px"; panel.style.top = "auto";
      }
    }
    function toggle() { open = !open; if (open) placePanel(); panel.classList.toggle("open", open); refresh(); }

    // 還原上次位置（posVer<2 = 舊版右下/亂位，清掉套新預設右上角）
    try {
      chrome.storage.local.get(["pillPos", "posVer"], (o) => {
        if (!o || o.posVer !== 2) { chrome.storage.local.set({ posVer: 2 }); chrome.storage.local.remove("pillPos"); return; }
        if (o.pillPos) setPillPos(o.pillPos.left, o.pillPos.top);
      });
    } catch {}

    // 拖曳（移動 >5px 算拖動，否則算點擊開關面板）
    (function makeDraggable() {
      let sx, sy, moved, startLeft, startTop;
      pill.addEventListener("mousedown", (e) => {
        e.preventDefault();
        moved = false; sx = e.clientX; sy = e.clientY;
        const r = pill.getBoundingClientRect();
        startLeft = r.left; startTop = r.top;
        const mm = (ev) => {
          const dx = ev.clientX - sx, dy = ev.clientY - sy;
          if (!moved && Math.abs(dx) + Math.abs(dy) > 5) moved = true;
          if (moved) { setPillPos(startLeft + dx, startTop + dy); if (open) placePanel(); }
        };
        const mu = () => {
          document.removeEventListener("mousemove", mm);
          document.removeEventListener("mouseup", mu);
          if (!moved) toggle();
          else { const r2 = pill.getBoundingClientRect(); try { chrome.storage.local.set({ pillPos: { left: r2.left, top: r2.top } }); } catch {} }
        };
        document.addEventListener("mousemove", mm);
        document.addEventListener("mouseup", mu);
      });
    })();

    $(".x").onclick = () => { open = false; panel.classList.remove("open"); };
    $(".rf").onclick = () => refresh();
    $(".cl").onclick = async () => { await msg({ type: "clear" }); refresh(); toast("已清空"); };

    // 點面板/藥丸以外收起
    document.addEventListener("click", (e) => {
      if (open && !e.composedPath().includes(host)) { open = false; panel.classList.remove("open"); }
    });

    // 背景可能在面板開著時嗅到新資源 → 輪詢更新 badge/清單
    setInterval(refresh, 1500);
    refresh();
  })();
}
