// douyin.js — 跑在抖音頁面自己的 context（manifest world: MAIN），讀網頁畫面上已有的影片資料。
// 為什麼：yt-dlp 的抖音解析會整個失效（Fresh cookies are needed），但網頁畫卡片/播放器時
// 影片網址已掛在 React 元件 props 上（awemeInfo / item），直接讀即可，不發任何請求。
// content.js（隔離世界）發 vdl-douyin-ask(影片id) → 這裡同步回 vdl-douyin-answer(JSON)。
(function () {
  // 從元素往上找 React props 裡「同 id 且含 video」的影片資料
  function fromElement(el, id) {
    const key = Object.keys(el).find((k) => k.startsWith("__reactFiber$"));
    for (let f = key && el[key], n = 0; f && n < 25; f = f.return, n++) {
      for (const v of Object.values(f.memoizedProps || {})) {
        if (v && typeof v === "object" && String(v.awemeId || "") === id && v.video?.bitRateList?.length) return v; // 有的 props 是沒網址的殘本，跳過
      }
    }
    return null;
  }
  function findVideo(id) {
    const roots = document.querySelectorAll(`[data-aweme-id="${id}"], [data-e2e-vid="${id}"]`);
    for (const root of roots) {
      for (const el of [root, ...root.querySelectorAll("*")].slice(0, 60)) {
        const v = fromElement(el, id);
        if (v) return v;
      }
    }
    for (const el of document.querySelectorAll("video")) { // 單支頁沒有上面的標記 → 從播放器找
      const v = fromElement(el, id);
      if (v) return v;
    }
    return null;
  }
  document.addEventListener("vdl-douyin-ask", (e) => {
    let out = null;
    try {
      const id = String(e.detail);
      const v = /^\d+$/.test(id) && findVideo(id);
      if (v) {
        // format=mp4 才是音畫合一（dash 是分軌，下來只有聲音或畫面）；H.264 優先（QuickTime 能播）→ 解析度
        const best = (v.video.bitRateList || []).filter((b) => b.format === "mp4" && b.playAddr?.length)
          .sort((a, b) => (a.isH265 ? 1 : 0) - (b.isH265 ? 1 : 0) || b.width * b.height - a.width * a.height)[0];
        // 抖音隨機分配 CDN：douyinvod 約 1MB/s，zjcdn 實測只有 50~90KB/s → 沒分到快的就用 playApi（會轉到 douyinvod）
        const src = best?.playAddr.find((a) => /\.douyinvod\.com\//.test(a.src))?.src || v.video.playApi || best?.playAddr[0]?.src;
        if (src) out = { url: new URL(src, location.href).href.replace(/^http:/, "https:"), // 首屏卡片給的是 http:
          title: String(v.desc || "").split("#")[0].trim().slice(0, 40) };
      }
    } catch {}
    document.dispatchEvent(new CustomEvent("vdl-douyin-answer", { detail: JSON.stringify(out) }));
  });
})();
