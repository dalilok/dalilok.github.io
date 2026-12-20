// يجلب آخر فيديوهات قناة دليلك الطويلة وأرقامها من YouTube Data API ويكتب data.json (الشورتس لا تُحسب ولا تظهر)
// يعمل في GitHub Actions مرة كل يوم. يحتاج المفتاح في السر YT_API_KEY.
import { writeFile, readFile } from "node:fs/promises";

const KEY = process.env.YT_API_KEY;
const CHANNEL_ID = "UCYSyVgXzbOpOq5QcbhAJCCg";
const MIN_SECONDS = 181; // أقصر من 3 دقائق = Shorts، لا تظهر في المكتبة
if (!KEY) { console.error("YT_API_KEY is missing"); process.exit(1); }

const api = async (path, params) => {
  const u = new URL("https://www.googleapis.com/youtube/v3/" + path);
  for (const [k, v] of Object.entries({ ...params, key: KEY })) u.searchParams.set(k, v);
  const r = await fetch(u);
  if (!r.ok) throw new Error(path + " " + r.status + " " + (await r.text()));
  return r.json();
};

const secs = iso => {
  const m = /PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/.exec(iso || "") || [];
  return (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0);
};
const clock = s => {
  const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${x}` : `${m}:${x}`;
};

const ch = (await api("channels", { part: "statistics,contentDetails", id: CHANNEL_ID })).items[0];
const uploads = ch.contentDetails.relatedPlaylists.uploads;

const ids = [];
let pageToken = "";
do {
  const p = await api("playlistItems", { part: "contentDetails", playlistId: uploads, maxResults: 50, ...(pageToken && { pageToken }) });
  ids.push(...p.items.map(i => i.contentDetails.videoId));
  pageToken = p.nextPageToken || "";
} while (pageToken && ids.length < 500);

const videos = [];
for (let i = 0; i < ids.length; i += 50) {
  const r = await api("videos", { part: "snippet,contentDetails,statistics,status", id: ids.slice(i, i + 50).join(",") });
  for (const v of r.items) {
    const s = secs(v.contentDetails.duration);
    if (v.status.privacyStatus !== "public" || s < MIN_SECONDS || v.snippet.liveBroadcastContent !== "none") continue;
    videos.push({ id: v.id, t: v.snippet.title, d: clock(s), v: +v.statistics.viewCount || 0, p: v.snippet.publishedAt });
  }
}
videos.sort((a, b) => b.p.localeCompare(a.p));

// الأقسام: تُقرأ من categories.json الذي تعدّله أنت. الفيديو الجديد يأخذ قسما تلقائيا ويُضاف إلى الملف.
// قائمة الأقسام تأتي من content.json (تعدّلها من لوحة التحكم)
let CATLIST = [
  { key: "capcut", ar: "كابكات" }, { key: "phone", ar: "تطبيقات الهاتف" }, { key: "ai", ar: "الذكاء الاصطناعي" },
  { key: "tips", ar: "نصائح المونتاج" }, { key: "tools", ar: "أدوات أخرى مفيدة" }
];
try {
  const c = JSON.parse(await readFile("content.json", "utf8"));
  if (Array.isArray(c.categories) && c.categories.length) CATLIST = c.categories.filter(x => x.key && x.ar);
} catch { console.log("content.json غير موجود، سأستعمل الأقسام الافتراضية"); }
const NAMES = Object.fromEntries(CATLIST.map(c => [String(c.ar).trim(), c.key]));
const KEYS = new Set(CATLIST.map(c => c.key));
const KEY_NAME = Object.fromEntries(CATLIST.map(c => [c.key, String(c.ar).trim()]));
const rule = t => /ذكاء|claude|higgsfield|\bai\b|veo|kling|شخصية/i.test(t) ? "ai"
  : /كابكات|كاب كات|capcut|انتقال|transition/i.test(t) ? "capcut"
  : /هاتف|الموبايل|\bvn\b|alight|inshot/i.test(t) ? "phone"
  : /صوت|audio|كانفا|canva|صورة مصغرة|thumbnail|أداة|برنامج مجاني/i.test(t) ? "tools" : "tips";
const auto = t => { const k = rule(t); return KEYS.has(k) ? k : CATLIST[0].key; };
let cats = { "الفيديوهات": [] };
try { cats = JSON.parse(await readFile("categories.json", "utf8")); } catch { console.log("categories.json غير موجود أو فيه خطأ، سأستعمل التصنيف التلقائي"); }
if (!Array.isArray(cats["الفيديوهات"])) cats["الفيديوهات"] = [];
const byId = new Map(cats["الفيديوهات"].map(e => [e.id, e]));
for (const v of videos) {
  let e = byId.get(v.id);
  if (!e) { e = { "العنوان": v.t, "القسم": KEY_NAME[auto(v.t)], "id": v.id }; cats["الفيديوهات"].unshift(e); byId.set(v.id, e); }
  e["العنوان"] = v.t;
  // القسم يمكن أن يكون اسما واحدا أو قائمة أسماء (الفيديو في أكثر من قسم)
  const names = (Array.isArray(e["القسم"]) ? e["القسم"] : [e["القسم"]]).map(n => String(n || "").trim()).filter(Boolean);
  const keys = [...new Set(names.map(n => NAMES[n]).filter(Boolean))];
  for (const n of names) if (!NAMES[n]) console.log(`قسم غير معروف "${n}" للفيديو ${v.id}`);
  v.cs = keys.length ? keys : [auto(v.t)];
  v.c = v.cs[0];
}
cats["الأقسام المتاحة"] = CATLIST.map(c => String(c.ar).trim());
await writeFile("categories.json", JSON.stringify(cats, null, 1) + "\n");

const data = {
  updated: new Date().toISOString(),
  subscribers: +ch.statistics.subscriberCount || 0,
  videoCount: videos.length, // الفيديوهات الطويلة فقط، بدون الشورتس
  videos
};
await writeFile("data.json", JSON.stringify(data, null, 1));
console.log(`OK: ${videos.length} videos, ${data.subscribers} subscribers`);
