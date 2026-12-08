// 影片下載器 — 本地網頁 GUI 後端
// 起伺服器：node server.js   →   瀏覽器開 http://127.0.0.1:7654
// 無外部套件，全用 Node 內建模組 + 系統 yt-dlp/ffmpeg

const http = require("http");
const { spawn } = require("child_process");
const fs = require("fs");
const path = require("path");
const os = require("os");

const PORT = 7654;
const DLDIR = path.join(os.homedir(), "Downloads");
// 擴充 /enqueue 下載任務清單（記憶體，GUI 輪詢 /jobs 顯示）
let JOBS = [];
let jobSeq = 0;
const PROCS = {}; // jobId → yt-dlp child process（供取消 kill；不進 JSON）
// 待確認清單：scheme 喚起先丟這，GUI 跳規格小窗，使用者按下載才轉成 JOB
let PENDING = [];
let pendSeq = 0;

// 展開路徑開頭的 ~ / $HOME；resolve 後限制在 home 或 /Volumes 下（防路徑穿越亂寫檔）
function expandDir(dir) {
  if (!dir) return DLDIR;
  dir = dir.replace(/^~(?=[\/\\]|$)/, os.homedir()).replace(/^\$HOME/, os.homedir()).replace(/^%USERPROFILE%/i, os.homedir());
  const abs = path.resolve(dir);
  const home = os.homedir();
  if (abs === home || abs.startsWith(home + path.sep)) return abs;
  // Windows：允許任意絕對路徑（D:\、E:\ 等別的磁碟）；仍靠 path.resolve 收斂 .. 防穿越
  if (process.platform === "win32" && path.isAbsolute(abs)) return abs;
  // macOS：外接碟掛在 /Volumes
  if (process.platform !== "win32" && abs.startsWith("/Volumes" + path.sep)) return abs;
  return DLDIR;
}
// 檔名消毒：砍路徑分隔/.. 防穿越（% 轉義在組 -o template 時才做，避免重複轉義）
function sanitizeName(name) {
  if (!name) return "";
  return String(name)
    .replace(/[\\/]+/g, "_")
    .replace(/\.\./g, "_")
    .replace(/[\0-\x1f:*?"<>|]+/g, "_")
    .trim();
}
// Origin 白名單：本地 server 沒認證，靠 Origin 擋「惡意網頁 fetch 127.0.0.1 驅動下載」(CSRF)。
// 放行：無 Origin（curl / 同源 GET / scheme 喚起）、自家擴充、GUI 自己。
function originAllowed(origin) {
  if (!origin) return true;
  return origin.startsWith("chrome-extension://") || origin === `http://127.0.0.1:${PORT}`;
}
// /pending GET 專用 token：curl(App) 和惡意網頁 <img> 都沒 Origin，分不出來 →
// 靠共享秘密區分。啟動時生成寫 ~/.videodl_token(0600)，App 端 curl 讀檔帶上。
const TOKEN_FILE = path.join(os.homedir(), ".videodl_token");
let TOKEN = "";
try {
  TOKEN = fs.readFileSync(TOKEN_FILE, "utf8").trim();
} catch {}
if (!TOKEN) {
  TOKEN = require("crypto").randomBytes(24).toString("hex");
  try { fs.writeFileSync(TOKEN_FILE, TOKEN, { mode: 0o600 }); } catch (e) { console.error("token 檔寫入失敗:", e.message); }
}
// 確保找得到 yt-dlp / ffmpeg（GUI 啟動時 PATH 可能不全）
// 只在 macOS 補 Mac 常見路徑；Windows 沿用系統 PATH（yt-dlp/ffmpeg 需在 PATH 中）
const ENV = Object.assign({}, process.env);
if (process.platform === "darwin") {
  ENV.PATH = "/opt/homebrew/bin:/usr/local/bin:/Library/Frameworks/Python.framework/Versions/3.14/bin:" + (process.env.PATH || "");
}
// 強制 yt-dlp(Python) 用 UTF-8 輸出 stdout：Windows 預設用系統碼頁(cp950)印中文檔名，
// server 以 UTF-8 讀 → 進度面板顯示亂碼。設這兩個讓 Python 輸出 UTF-8，顯示才正確。
// （只影響 stdout 顯示；實際檔名由 -o 參數決定，本來就正確。）
ENV.PYTHONUTF8 = "1";
ENV.PYTHONIOENCODING = "utf-8";

// yt-dlp 版本/新鮮度：TikTok/抖音等反爬快變動站，yt-dlp 舊了會無聲失效（抽不到、只剩音檔）。
// 啟動時查一次，GUI 開 /health 讀 → 過期就橫幅提醒更新。版本號格式 YYYY.MM.DD(.dev)。
const YTDLP_STALE_DAYS = 21;
const YTDLP_RECHECK_MS = 5 * 60 * 1000; // /health 進來若距上次查 > 5 分鐘就重查，免升級後還要重啟 server
let YTDLP = { version: "", ageDays: null, stale: false, checked: false };
let ytdlpCheckedAt = 0;
function checkYtdlp() {
  ytdlpCheckedAt = Date.now();
  return new Promise((resolve) => {
    try {
      const p = spawn("yt-dlp", ["--version"], { env: ENV });
      let out = "";
      p.stdout.on("data", (d) => (out += d));
      p.on("close", () => {
        const v = (out.trim().split(/\s+/)[0] || "");
        const m = v.match(/^(\d{4})\.(\d{2})\.(\d{2})/);
        if (m) {
          const ageDays = Math.floor((Date.now() - Date.UTC(+m[1], +m[2] - 1, +m[3])) / 86400000);
          YTDLP = { version: v, ageDays, stale: ageDays > YTDLP_STALE_DAYS, checked: true };
        } else {
          YTDLP = { version: v, ageDays: null, stale: true, checked: true }; // 認不出版本 → 當作該更新
        }
        if (YTDLP.stale) console.log(`[yt-dlp] 版本 ${YTDLP.version || "?"}（${YTDLP.ageDays ?? "?"} 天前）偏舊，主流站可能失效`);
        resolve();
      });
      p.on("error", () => { YTDLP = { version: "", ageDays: null, stale: true, checked: true }; resolve(); });
    } catch { YTDLP = { version: "", ageDays: null, stale: true, checked: true }; resolve(); }
  });
}
checkYtdlp();

// 一鍵更新 yt-dlp:先試 binary 自更(--update-to nightly);pip/套件管理器裝的不能自更 → 改用 pip 裝 nightly。更新後重查版本。
function updateYtdlp() {
  const log = [];
  const run = (cmd, args) => new Promise((res) => {
    log.push("$ " + cmd + " " + args.join(" ") + "\n");
    let p;
    try { p = spawn(cmd, args, { env: ENV }); }
    catch (e) { log.push("spawn 失敗: " + e.message + "\n"); return res(-1); }
    p.stdout.on("data", (d) => log.push(d.toString()));
    p.stderr.on("data", (d) => log.push(d.toString()));
    p.on("close", (code) => res(code));
    p.on("error", (e) => { log.push("錯誤: " + e.message + "\n"); res(-1); });
  });
  return (async () => {
    let code = await run("yt-dlp", ["--update-to", "nightly"]);
    if (code !== 0 || /pip|package manager|external|Use that to update/i.test(log.join(""))) {
      code = await run("python3", ["-m", "pip", "install", "-U", "--pre", "yt-dlp[default]"]);
    }
    await checkYtdlp();
    return { ok: code === 0, ytdlp: YTDLP, log: log.join("").slice(-3000) };
  })();
}

function send(res, code, type, body) {
  const origin = res.req?.headers?.origin;
  const h = { "Content-Type": type };
  if (origin && originAllowed(origin)) h["Access-Control-Allow-Origin"] = origin;
  res.writeHead(code, h);
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve) => {
    let d = "";
    req.on("data", (c) => {
      d += c;
      if (d.length > 1048576) { req.destroy(); resolve({}); } // 1MB 上限，防灌爆
    });
    req.on("end", () => { try { resolve(JSON.parse(d || "{}")); } catch { resolve({}); } });
  });
}

// 殺整棵進程樹：yt-dlp 下 HLS 會 spawn ffmpeg，只 kill yt-dlp 會留孤兒 ffmpeg 續跑。
// spawn 時 detached:true 讓子進程自成 process group → kill(-pid) 連坐整組。
function spawnDl(args) {
  return spawn("yt-dlp", args, { env: ENV, detached: process.platform !== "win32" });
}
function killTree(p) {
  if (!p || p.killed) return;
  try {
    if (process.platform === "win32") {
      spawn("taskkill", ["/pid", String(p.pid), "/T", "/F"]);
    } else {
      process.kill(-p.pid, "SIGTERM"); // 負 pid = 整個 process group
    }
  } catch { try { p.kill(); } catch {} }
}

// --cookies-from-browser 來源對照（probe / enqueue 共用）：借「觸發下載的那個瀏覽器」的 cookie。
// 借錯瀏覽器會缺登入態 → X/NSFW/CF 站 403；TikTok 沒 cookie 則撞 JS challenge。
const COOKIE_BROWSERS = { chrome: "chrome", brave: "brave", edge: "edge", opera: "opera", vivaldi: "vivaldi" };

// 擴充推來的 cookies.txt 存這（抖音/TikTok 等要 cookie、但 yt-dlp 讀不到瀏覽器 DB 的站）。
// 一站一檔（檔名=註冊網域，如 douyin.com.txt），0600。有檔就用 --cookies <檔> 取代 --cookies-from-browser。
const COOKIE_DIR = path.join(os.homedir(), ".videodl_cookies");
try { fs.mkdirSync(COOKIE_DIR, { recursive: true, mode: 0o700 }); } catch {}

// 下載暫存夾:建在「下載資料夾裡」的 .videodl_tmp/<id> 子夾(同一顆碟 → 成品搬回瞬間、無跨碟問題)。
// 碎檔/.part 全在這子夾,下載中下載夾只多一個 .videodl_tmp 子夾,不散一堆碎檔;完成即清。
const TMP_SUB = ".videodl_tmp";
// 啟動時清掉預設下載夾的孤兒暫存(上次中斷/當掉殘留;指定別的夾那份由各下載自己 rmTemp 清)
try { fs.rmSync(path.join(DLDIR, TMP_SUB), { recursive: true, force: true }); } catch {}
function jobTemp(outDir, id) {
  const d = path.join(outDir, TMP_SUB, String(id).replace(/[^\w.-]/g, "_"));
  try { fs.mkdirSync(d, { recursive: true }); } catch {}
  return d;
}
function rmTemp(d) {
  try {
    if (!d || path.basename(path.dirname(d)) !== TMP_SUB) return; // 只刪 .videodl_tmp 底下的子夾,保險
    fs.rmSync(d, { recursive: true, force: true });
    try { fs.rmdirSync(path.dirname(d)); } catch {} // 父 .videodl_tmp 空了就收掉
  } catch {}
}
// 下載成功後把暫存夾的成品搬到真正下載夾:同碟秒搬(rename);跨碟(EXDEV)改 copy+刪。回傳搬了幾個檔。
// 下載夾已有同名檔 → 加 (2)(3)… 絕不覆蓋；影片與字幕用同一個編號，播放器才認得是一組。
// 搬失敗會丟例外（呼叫端走 rescueTemp），不可吞掉：吞掉後暫存夾一刪，剛下好的影片就沒了。
function moveOut(tmp, outDir) {
  fs.mkdirSync(outDir, { recursive: true });
  const names = fs.readdirSync(tmp);
  const size = (f) => fs.statSync(path.join(tmp, f)).size;
  const main = names.slice().sort((x, y) => size(y) - size(x))[0] || ""; // 最大的就是影片
  const stem = path.parse(main).name;
  const rename = (f, n) => {
    if (n === 1) return f;
    const base = f.startsWith(stem) ? stem : path.parse(f).name; // 片名.zh-TW.srt → 片名 (2).zh-TW.srt
    return base + " (" + n + ")" + f.slice(base.length);
  };
  let n = 1;
  while (names.some((f) => fs.existsSync(path.join(outDir, rename(f, n))))) n++;
  for (const f of names) {
    const src = path.join(tmp, f), dst = path.join(outDir, rename(f, n));
    try { fs.renameSync(src, dst); }
    catch (e) {
      if (e.code !== "EXDEV") throw e;
      fs.copyFileSync(src, dst, fs.constants.COPYFILE_EXCL);
      fs.unlinkSync(src);
    }
  }
  return { count: names.length, name: main && rename(main, n), renamed: n > 1 };
}
// 搬檔失敗：把暫存子夾移出 .videodl_tmp（那裡下次啟動會被清空），保住已下載的檔。回傳檔案所在位置。
function rescueTemp(tmp, outDir) {
  const keep = path.join(outDir, "搬移失敗_" + path.basename(tmp));
  try { fs.renameSync(tmp, keep); return keep; } catch { return tmp; }
}
function cookieFileFor(url) {
  let host = "";
  try { host = new URL(url).hostname.toLowerCase(); } catch { return null; }
  try {
    for (const f of fs.readdirSync(COOKIE_DIR)) {
      if (!f.endsWith(".txt")) continue;
      const dom = f.slice(0, -4);
      if (host === dom || host.endsWith("." + dom)) {
        const p = path.join(COOKIE_DIR, f);
        if (fs.statSync(p).size > 0) return p;
      }
    }
  } catch {}
  return null;
}
// 決定 cookie 參數：該站有擴充推來的 cookie 檔就用檔；否則沿用 --cookies-from-browser <瀏覽器>
function cookieTokens(url, browser) {
  // YouTube:帶瀏覽器 cookie 反而會被導到壞掉的 client（報 "The page needs to be reloaded" 下不了），
  // 公開片本來就不需要 cookie；yt-dlp 官方也不建議對 YouTube 用 --cookies-from-browser（易觸發此錯 + 帳號風險）。
  // → 對 youtube 一律不帶 cookie（會員/年齡限制片本來帶了也照壞，無損失）。
  let host = "";
  try { host = new URL(url).hostname.toLowerCase(); } catch {}
  if (/(^|\.)(youtube\.com|youtu\.be)$/.test(host)) return [];
  const f = cookieFileFor(url);
  if (f) return ["--cookies", f];
  return ["--cookies-from-browser", COOKIE_BROWSERS[browser] || "chrome"];
}

// 部分站的 CDN token 驗證要特定 Origin 標頭(光 --referer 不夠會 403)。
// 巴哈動畫瘋:m3u8 在 bahamut.akamaized.net、來源 ani.gamer.com.tw，缺 Origin → Akamai 403。
// referer 沒帶時一併補上(讓相對子清單/切片的 hdntl 路徑 token 走得通)。
function siteHeaders(url, referer) {
  const h = [];
  let host = "", refHost = "";
  try { host = new URL(url).hostname.toLowerCase(); } catch {}
  try { refHost = referer ? new URL(referer).hostname.toLowerCase() : ""; } catch {}
  if (/(^|\.)bahamut\.akamaized\.net$/.test(host) || /(^|\.)gamer\.com\.tw$/.test(refHost)) {
    h.push("--add-header", "Origin:https://ani.gamer.com.tw");
    if (!referer) h.push("--referer", "https://ani.gamer.com.tw/");
  }
  return h;
}

// 觀看頁網址正規化（server 端保險，涵蓋擴充舊版 / 手動貼 / scheme 各路徑）：
// 抖音精選/feed 頁是 /jingxuan?modal_id=<id>（或 /user/..?modal_id=<id>），yt-dlp 只認 /video/<id>，
// 不轉會 Unsupported URL。只動 douyin.com 頁網址；CDN 分軌媒體 URL（douyinvod 等）不受影響。
function canonicalUrl(url) {
  try {
    const u = new URL(url);
    if (/(^|\.)douyin\.com$/i.test(u.hostname)) {
      const id = u.searchParams.get("modal_id") || (u.pathname.match(/\/video\/(\d+)/) || [])[1];
      if (id) return `https://www.douyin.com/video/${id}`;
    }
  } catch {}
  return url;
}

// 字幕參數:subLangs 逗號語言清單;"none"/空=不下字幕;undefined=預設台灣繁中。
// --write-auto-subs 讓「選的語言只有自動字幕」時也抓得到;--sub-langs 限制範圍不洗版。
function subArgs(subLangs) {
  if (subLangs === "none") return [];
  const langs = (subLangs && String(subLangs).trim()) ? String(subLangs).trim() : "zh-Hant,zh-TW,zh-Hant-TW,zh";
  return ["--write-subs", "--write-auto-subs", "--sub-langs", langs, "--embed-subs", "--convert-subs", "srt"];
}

// 解析畫質：yt-dlp -J
// 帶 cookie 解析：TikTok 等站沒 cookie 的 -J 會撞 JS challenge（rehydration 失敗）→ 列不出畫質、
// 走不到下載。download 早就帶 cookie，probe 沒帶是漏洞，這裡補齊。
// cookie 抄取失敗（瀏覽器開著鎖 DB / Chrome 127+ App-Bound 加密）→ 去掉 cookie 重試一次（公開內容照解）。
function probe(url, referer, browser) {
  const parseOut = (out) => {
    const j = JSON.parse(out);
    const fmts = (j.formats || [])
      .filter((f) => f.vcodec && f.vcodec !== "none") // 有畫面的
      .map((f) => ({
        id: f.format_id,
        height: f.height || 0,
        ext: f.ext,
        note: f.format_note || "",
        tbr: f.tbr || 0,
        size: f.filesize || f.filesize_approx || 0,
      }))
      .sort((a, b) => (b.height - a.height) || (b.tbr - a.tbr));
    const subs = Object.keys(j.subtitles || {});           // 真人字幕語言
    const autoSubs = Object.keys(j.automatic_captions || {}); // 自動字幕語言(可能上百)
    return { ok: true, title: j.title || "", formats: fmts, subs, autoSubs };
  };
  const run = (args, isRetry) => new Promise((resolve) => {
    let out = "", err = "";
    const p = spawn("yt-dlp", args, { env: ENV });
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (err += d));
    p.on("close", (code) => {
      if (code === 0) {
        try { resolve(parseOut(out)); } catch (e) { resolve({ ok: false, error: "解析輸出異常" }); }
        return;
      }
      const cookieFail = /could not copy .*cookie|cookies? from .*browser|cookie database/i.test(err);
      if (!isRetry && cookieFail) {
        // 去掉 --cookies-from-browser <src> 兩個 token 後重試（同 enqueue 邏輯）
        const noCookie = args.filter((a, i) => a !== "--cookies-from-browser" && args[i - 1] !== "--cookies-from-browser");
        run(noCookie, true).then(resolve);
        return;
      }
      resolve({ ok: false, error: (err.trim().split("\n").pop() || "解析失敗") });
    });
    p.on("error", () => resolve({ ok: false, error: "找不到 yt-dlp" }));
  });
  const base = ["-J", "--no-warnings", "--no-playlist", "--impersonate", "chrome", ...cookieTokens(url, browser), ...siteHeaders(url, referer)];
  if (referer) base.push("--referer", referer);
  base.push(url);
  return run(base, false);
}

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, `http://127.0.0.1:${PORT}`);

  // Origin 閘門：非白名單來源（一般網頁）一律 403，擋 CSRF 驅動下載
  const origin = req.headers.origin;
  if (!originAllowed(origin)) {
    res.writeHead(403, { "Content-Type": "text/plain" });
    res.end("forbidden origin");
    return;
  }

  // CORS 預檢（popup 從 chrome-extension:// POST JSON 會先送 OPTIONS）
  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": origin || "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "Access-Control-Max-Age": "86400",
    });
    res.end();
    return;
  }

  // 首頁（注入 token → GUI 的 /download EventSource 帶上，過 CSRF 閘門）
  if (u.pathname === "/" || u.pathname === "/index.html") {
    const html = fs.readFileSync(path.join(__dirname, "gui.html"), "utf8").replace(/__VDL_TOKEN__/g, TOKEN);
    send(res, 200, "text/html; charset=utf-8", html);
    return;
  }

  // 解析畫質
  if (u.pathname === "/probe" && req.method === "POST") {
    const b = await readBody(req);
    if (!b.url) { send(res, 200, "application/json", JSON.stringify({ ok: false, error: "沒有網址" })); return; }
    const r = await probe(canonicalUrl(b.url), b.referer, b.browser);
    send(res, 200, "application/json", JSON.stringify(r));
    return;
  }

  // 下載（SSE 即時進度）
  // GET 端點無法靠 Origin 擋 CSRF（惡意頁 <img src>/EventSource 沒 Origin 也放行）→ 驗共享 token。
  // token 只注入自家 gui.html（同源），惡意跨源頁讀不到（讀 GUI 會撞 Origin 閘門 403）。
  if (u.pathname === "/download" && req.method === "GET") {
    if (u.searchParams.get("token") !== TOKEN) { send(res, 403, "text/plain", "bad token"); return; }
    const url = canonicalUrl(u.searchParams.get("url"));
    const fmt = u.searchParams.get("format") || "";
    const name = sanitizeName(u.searchParams.get("name") || "");
    const referer = u.searchParams.get("referer") || "";
    const subLangs = u.searchParams.get("subLangs");
    const outDir = expandDir(u.searchParams.get("dir") || ""); // 可指定下載夾（Windows 別的磁碟也行）
    const tmp = jobTemp(outDir, "sse" + Date.now()); // 先下到暫存夾,成功才搬回 outDir
    if (!url) { send(res, 400, "text/plain", "no url"); return; }

    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      "Connection": "keep-alive",
    });
    const ev = (obj) => res.write(`data: ${JSON.stringify(obj)}\n\n`);

    // cookie：該站有擴充推來的 cookie 檔就用檔，否則借來源瀏覽器
    const args = ["--newline", "--no-warnings", "--concurrent-fragments", "4", "--fragment-retries", "20", "--retry-sleep", "fragment:exp=1:30", "--no-mtime", "--impersonate", "chrome", ...cookieTokens(url, u.searchParams.get("browser")), ...siteHeaders(url, referer), "--merge-output-format", "mp4", ...subArgs(subLangs)];
    if (fmt) args.push("-f", fmt);
    else args.push("-S", "vcodec:h264,res,acodec:aac"); // 沒指定畫質時偏好 H.264+AAC，避開 QuickTime 吃不動的 AV1
    if (referer) args.push("--referer", referer);
    args.push("-o", path.join(tmp, (name ? name.replace(/%/g, "%%") : "%(title)s") + ".%(ext)s"), url);

    ev({ type: "log", line: "yt-dlp " + args.join(" ") });

    // cookie 抄取失敗（瀏覽器開著鎖 DB / Chrome 127+ 加密）→ 去掉 --cookies-from-browser 重試一次
    let curP = null;
    const runDl = (dlArgs, isRetry) => {
      const p = spawnDl(dlArgs);
      curP = p;
      let cookieFail = false, http2Fail = false, sslFail = false, fragSkip = 0;
      const onLine = (buf) => {
        for (const line of buf.toString().split(/\r?\n/)) {
          if (!line.trim()) continue;
          if (/could not copy .*cookie|cookies? from .*browser|cookie database/i.test(line)) cookieFail = true;
          if (/Violation in HTTP messaging rule|curl: ?\(92\)|invalid frame/i.test(line)) http2Fail = true;
          if (/curl: ?\(60\)|SSL certificate problem|self.signed certificate|certificate verify/i.test(line)) sslFail = true;
          if (/Skipping fragment/i.test(line)) fragSkip++; // 分段重試耗盡被跳過 → 成品會缺段
          const m = line.match(/\[download\]\s+([\d.]+)%/);
          if (m) ev({ type: "progress", pct: parseFloat(m[1]), line });
          else ev({ type: "log", line });
        }
      };
      p.stdout.on("data", onLine);
      p.stderr.on("data", onLine);
      p.on("close", (code) => {
        if (code !== 0 && !isRetry && (cookieFail || http2Fail || sslFail)) {
          let retry = dlArgs;
          if (cookieFail) retry = retry.filter((a, i) => a !== "--cookies-from-browser" && retry[i - 1] !== "--cookies-from-browser");
          if (http2Fail) retry = retry.filter((a, i) => a !== "--impersonate" && retry[i - 1] !== "--impersonate");
          if (sslFail && !retry.includes("--no-check-certificates")) retry = [...retry, "--no-check-certificates"]; // 對方憑證自簽 → 略過驗證
          ev({ type: "log", line: sslFail ? "對方站憑證有問題（自簽），略過憑證驗證重試…" : http2Fail ? "對方站 HTTP/2 不相容，改用 HTTP/1.1 重試…" : "cookie 讀取失敗，改用無 cookie 重試…" });
          runDl(retry, true);
          return;
        }
        if (code === 0) {
          try {
            const mv = moveOut(tmp, outDir);
            ev({ type: "log", line: mv.renamed ? "下載夾已有同名檔，另存為：" + mv.name : "已存到下載夾（搬移 " + mv.count + " 檔）" });
          } catch (e) {
            ev({ type: "error", line: "存檔失敗（" + e.message + "），影片保留在：" + rescueTemp(tmp, outDir) });
            res.end();
            return;
          }
          if (fragSkip) ev({ type: "log", line: "⚠ 有 " + fragSkip + " 個分段下載失敗被跳過,影片可能不完整(跳格/卡住),建議重下" });
        }
        rmTemp(tmp);
        ev({ type: code === 0 ? "done" : "error", code, incomplete: code === 0 ? fragSkip : 0 });
        res.end();
      });
      p.on("error", (e) => { rmTemp(tmp); ev({ type: "error", line: String(e.message) }); res.end(); });
    };
    runDl(args, false);

    req.on("close", () => curP && killTree(curP)); // 連 ffmpeg 一起殺，不留孤兒
    return;
  }

  // 擴充轉發：接 url → spawn yt-dlp 背景下載，狀態進 JOBS 清單供 GUI 輪詢顯示。
  // 立即回 200 不等下載完（popup 按一下就走），但保留進度/錯誤讓 GUI 看得到。
  // 只收 POST（GET 會被 <img> 之類無 Origin 請求繞過閘門；scheme 喚起走 /pending）。
  if (u.pathname === "/enqueue" && req.method === "POST") {
    const b = await readBody(req);
    if (!b.url) { send(res, 200, "application/json", JSON.stringify({ ok: false, error: "沒有網址" })); return; }
    b.url = canonicalUrl(b.url);
    b.name = sanitizeName(b.name);

    // --cookies-from-browser：借「觸發下載的那個瀏覽器」的 cookie（Brave 嗅到的要借 Brave 的，
    // 借錯瀏覽器會缺登入態 → X/NSFW/CF 站 403）。破 anime1 / CF+cookie 鎖站。（對照表在檔頭 probe 上方）
    const outDir = expandDir(b.dir);
    const tmp = jobTemp(outDir, "e" + Date.now()); // 先下到暫存夾,成功才搬回 outDir
    const args = ["--newline", "--no-warnings", "--concurrent-fragments", "4", "--fragment-retries", "20", "--retry-sleep", "fragment:exp=1:30", "--no-mtime", "--impersonate", "chrome", ...cookieTokens(b.url, b.browser), ...siteHeaders(b.url, b.referer), "--merge-output-format", "mp4", ...subArgs(b.subLangs)];
    if (b.format) args.push("-f", b.format);
    else args.push("-S", "vcodec:h264,res,acodec:aac"); // 沒指定畫質時偏好 H.264+AAC，避開 QuickTime 吃不動的 AV1
    if (b.referer) args.push("--referer", b.referer);
    args.push("-o", path.join(tmp, (b.name ? b.name.replace(/%/g, "%%") : "%(title)s") + ".%(ext)s"), b.url);

    console.log("[enqueue] yt-dlp " + args.join(" "));
    const job = {
      id: "e" + (++jobSeq),
      name: b.name || b.url.split("/").pop() || b.url,
      url: b.url,
      status: "downloading", // downloading | done | error
      pct: 0,
      log: "啟動中…",
      tail: ["$ yt-dlp " + args.join(" ")], // 完整輸出(給網頁終端機面板;上限 200 行)
      ts: Date.now(),
    };
    JOBS.unshift(job);
    if (JOBS.length > 50) JOBS.length = 50;

    try {
      // 帶 cookie 跑；若 cookie 抄取失敗（Chrome 開著鎖 DB / Chrome 127+ App-Bound 加密）
      // → 自動去掉 --cookies-from-browser 重試一次（公開內容照下，只有登入鎖站才真需要 cookie）。
      const runDl = (dlArgs, isRetry) => {
        const p = spawnDl(dlArgs); // detached=自成 process group（取消時連 ffmpeg 一起殺）
        PROCS[job.id] = p;
        let lastErr = "";
        let skipped = false;
        let cookieFail = false, http2Fail = false, sslFail = false, fragSkip = 0;
        const onLine = (buf) => {
          for (const line of buf.toString().split(/\r?\n/)) {
            if (!line.trim()) continue;
            const dest = line.match(/Destination:\s*(.+)$/);
            if (dest) job.name = dest[1].split("/").pop();
            if (/has already been downloaded/.test(line)) skipped = true; // 同名檔已存在，yt-dlp 沒下就收工
            if (/could not copy .*cookie|cookies? from .*browser|cookie database/i.test(line)) cookieFail = true;
          if (/Violation in HTTP messaging rule|curl: ?\(92\)|invalid frame/i.test(line)) http2Fail = true;
          if (/curl: ?\(60\)|SSL certificate problem|self.signed certificate|certificate verify/i.test(line)) sslFail = true;
          if (/Skipping fragment/i.test(line)) fragSkip++; // 分段重試耗盡被跳過 → 成品會缺段
            const m = line.match(/\[download\]\s+([\d.]+)%/);
            if (m) { job.pct = parseFloat(m[1]); job.log = line; }
            else { job.log = line; if (/error|ERROR/.test(line)) lastErr = line; }
            // 進度行原地覆蓋上一行(不然 tail 被上百個 % 洗版);其他行照推
            const t = job.tail || (job.tail = []);
            const isProg = /\[download\]\s+[\d.]+%/.test(line);
            if (isProg && t.length && /\[download\]\s+[\d.]+%/.test(t[t.length - 1])) t[t.length - 1] = line;
            else t.push(line);
            if (t.length > 200) t.shift();
          }
        };
        p.stdout.on("data", onLine);
        p.stderr.on("data", onLine);
        p.on("close", (code) => {
          delete PROCS[job.id];
          if (job.status === "cancelled") { rmTemp(tmp); return; } // 使用者取消 → 連暫存碎檔一起清
          if (code === 0) {
            let mv;
            try { mv = moveOut(tmp, outDir); }
            catch (e) {
              job.status = "error";
              job.log = "存檔失敗（" + e.message + "），影片保留在：" + rescueTemp(tmp, outDir);
              (job.tail || (job.tail = [])).push(job.log);
              return;
            }
            rmTemp(tmp); if (mv.name) job.name = mv.name; job.status = "done"; job.pct = 100; job.incomplete = fragSkip; job.log = fragSkip ? "⚠ 完成但有 " + fragSkip + " 個分段失敗被跳過,影片可能不完整,建議重下" : mv.renamed ? "完成（下載夾已有同名檔，另存為「" + mv.name + "」）" : "完成（已存到下載夾）"; if (fragSkip) (job.tail || (job.tail = [])).push(job.log); return; }
          if (!isRetry && (cookieFail || http2Fail || sslFail)) {
            let retry = dlArgs;
            if (cookieFail) retry = retry.filter((a, i) => a !== "--cookies-from-browser" && retry[i - 1] !== "--cookies-from-browser");
            if (http2Fail) retry = retry.filter((a, i) => a !== "--impersonate" && retry[i - 1] !== "--impersonate");
            if (sslFail && !retry.includes("--no-check-certificates")) retry = [...retry, "--no-check-certificates"]; // 對方憑證自簽 → 略過驗證
            job.pct = 0; job.log = sslFail ? "對方站憑證有問題（自簽），略過憑證驗證重試…" : http2Fail ? "對方站 HTTP/2 不相容，改用 HTTP/1.1 重試…" : "cookie 讀取失敗（瀏覽器鎖住），改用無 cookie 重試…";
            runDl(retry, true);
            return;
          }
          rmTemp(tmp); // 失敗 → 清暫存碎檔
          job.status = "error";
          job.log = cookieFail ? "cookie 讀取失敗且無 cookie 也下不了（此站需登入態，請關閉該瀏覽器再試）" : (lastErr || ("yt-dlp 結束碼 " + code));
        });
        p.on("error", (e) => { delete PROCS[job.id]; rmTemp(tmp); job.status = "error"; job.log = "找不到 yt-dlp：" + e.message; });
      };
      runDl(args, false);
      send(res, 200, "application/json", JSON.stringify({ ok: true, id: job.id }));
    } catch (e) {
      job.status = "error"; job.log = String(e.message);
      send(res, 200, "application/json", JSON.stringify({ ok: false, error: String(e.message) }));
    }
    return;
  }

  // GUI 輪詢：擴充下載任務清單
  if (u.pathname === "/jobs" && req.method === "GET") {
    send(res, 200, "application/json", JSON.stringify({ jobs: JOBS }));
    return;
  }

  // yt-dlp 新鮮度：GUI 載入時讀，過期橫幅提醒更新
  // 距上次查 > 5 分鐘就重查再回（升級 yt-dlp 後重載 GUI 即更新，不必重啟 server）
  if (u.pathname === "/health" && req.method === "GET") {
    if (Date.now() - ytdlpCheckedAt > YTDLP_RECHECK_MS) await checkYtdlp();
    send(res, 200, "application/json", JSON.stringify({ ok: true, ytdlp: YTDLP, staleDays: YTDLP_STALE_DAYS }));
    return;
  }

  // yt-dlp 一鍵更新(GUI 過期橫幅的「立即更新」鈕)
  if (u.pathname === "/update-ytdlp" && req.method === "POST") {
    const r = await updateYtdlp();
    send(res, 200, "application/json", JSON.stringify(r));
    return;
  }

  // 擴充推 cookie：抖音/TikTok 等要 cookie 的站，擴充用 chrome.cookies API 讀好轉 Netscape 格式送來，
  // 寫 ~/.videodl_cookies/<網域>.txt（0600）。download/probe/enqueue 該站就改用 --cookies <檔>。
  // Origin 閘門已擋非擴充/GUI 來源；cookie 只落本機檔，不外連。
  if (u.pathname === "/cookies" && req.method === "POST") {
    const b = await readBody(req);
    const host = String(b.host || "").toLowerCase();
    if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(host) || host.includes("..")) { // 檔名消毒：只收正常網域
      send(res, 200, "application/json", JSON.stringify({ ok: false, error: "bad host" })); return;
    }
    if (!b.cookies || typeof b.cookies !== "string") { send(res, 200, "application/json", JSON.stringify({ ok: false, error: "no cookies" })); return; }
    try {
      fs.writeFileSync(path.join(COOKIE_DIR, host + ".txt"), b.cookies, { mode: 0o600 });
      console.log("[cookies] 收到 " + host + "（" + (b.cookies.match(/\n/g) || []).length + " 行）");
      send(res, 200, "application/json", JSON.stringify({ ok: true }));
    } catch (e) {
      send(res, 200, "application/json", JSON.stringify({ ok: false, error: String(e.message) }));
    }
    return;
  }

  // 待確認：scheme 喚起丟這（POST json 或 GET query）→ GUI 跳規格小窗
  if (u.pathname === "/pending" && (req.method === "POST" || req.method === "GET")) {
    // GET 無法用 Origin 區分「App 的 curl」和「惡意頁 <img>」→ 驗共享 token
    if (req.method === "GET" && u.searchParams.get("token") !== TOKEN) {
      send(res, 403, "text/plain", "bad token");
      return;
    }
    const b = req.method === "POST" ? await readBody(req) : {
      url: u.searchParams.get("url") || "",
      referer: u.searchParams.get("referer") || "",
      name: u.searchParams.get("name") || "",
      browser: u.searchParams.get("browser") || "",
    };
    if (!b.url) { send(res, 200, "application/json", JSON.stringify({ ok: false, error: "沒有網址" })); return; }
    const item = { id: "p" + (++pendSeq), url: canonicalUrl(b.url), referer: b.referer || "", name: sanitizeName(b.name || ""), browser: b.browser || "", ts: Date.now() };
    PENDING.push(item);
    if (PENDING.length > 20) PENDING.shift();
    console.log("[pending] " + item.url);
    send(res, 200, "application/json", JSON.stringify({ ok: true, id: item.id }));
    return;
  }

  // GUI 輪詢待確認清單
  if (u.pathname === "/pending/list" && req.method === "GET") {
    send(res, 200, "application/json", JSON.stringify({ pending: PENDING }));
    return;
  }

  // 移除待確認（按下載轉 JOB 後 / 取消時呼叫）
  if (u.pathname === "/pending/resolve" && req.method === "POST") {
    const b = await readBody(req);
    PENDING = PENDING.filter((p) => p.id !== b.id);
    send(res, 200, "application/json", JSON.stringify({ ok: true }));
    return;
  }

  // 清除任務。下載中一律保留（不誤清進行中）。
  //   done = 只清「完成」；all = 清「完成 + 失敗/取消」
  if (u.pathname === "/jobs/clear" && req.method === "POST") {
    const b = await readBody(req);
    if (b.mode === "all") JOBS = JOBS.filter((j) => j.status === "downloading");
    else JOBS = JOBS.filter((j) => j.status !== "done");
    send(res, 200, "application/json", JSON.stringify({ ok: true }));
    return;
  }

  // 取消單一任務：kill yt-dlp + 從清單移除
  if (u.pathname === "/jobs/cancel" && req.method === "POST") {
    const b = await readBody(req);
    const job = JOBS.find((j) => j.id === b.id);
    if (job) {
      job.status = "cancelled";
      const p = PROCS[b.id];
      if (p) { killTree(p); delete PROCS[b.id]; }
      JOBS = JOBS.filter((j) => j.id !== b.id);
    }
    send(res, 200, "application/json", JSON.stringify({ ok: true }));
    return;
  }

  send(res, 404, "text/plain", "not found");
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`影片下載器 GUI: http://127.0.0.1:${PORT}  (下載到 ${DLDIR})`);
});
