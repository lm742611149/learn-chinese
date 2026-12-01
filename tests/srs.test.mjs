// 生词复习排期(assets/srs.js)的单元测试 —— 纯函数,不需要模拟器。
//   node tests/srs.test.mjs
import S from "../assets/srs.js";

let fails = 0, n = 0;
function eq(name, got, want) {
  n++;
  const a = JSON.stringify(got), b = JSON.stringify(want);
  const pass = a === b;
  if (!pass) fails++;
  console.log((pass ? "  ✓ " : "  ✗ ") + name + (pass ? "" : "\n      got  " + a + "\n      want " + b));
}
const T = "2026-12-02";
const W = (...zs) => zs.map((z) => ({ z, p: "", e: "" }));

console.log("dates");
eq("addDays across a month end", S.addDays("2026-11-30", 2), "2026-12-02");
eq("addDays across a year end and back", S.addDays(S.addDays("2026-12-31", 1), -1), "2026-12-31");
eq("addDays over the DST change (March)", S.addDays("2026-03-07", 2), "2026-03-09");
eq("diffDays", S.diffDays("2026-11-25", T), 7);
eq("day() is the local calendar day", S.day(new Date(2026, 0, 5, 23, 59)), "2026-01-05");

console.log("new cards (learning steps)");
eq("new: intervals Again/Hard/Good/Easy", S.preview(null, T), [0, 1, 2, 4]);
const g1 = S.grade(null, S.GOOD, T);
eq("new + Good -> due in 2 days, r=1, ease untouched, first = today", g1, { d: "2026-12-04", i: 2, e: 250, r: 1, l: 0, t: T, f: T });
const a1 = S.grade(null, S.AGAIN, T);
eq("new + Again -> due today again, still learning", [a1.d, a1.i, a1.r, a1.e, a1.l], [T, 0, 0, 250, 0]);
eq("Again on a learning card is not a lapse", S.grade(a1, S.AGAIN, T).l, 0);
eq("learning card + Hard -> 1 day", S.grade(a1, S.HARD, T).i, 1);
eq("new + Easy -> 4 days", S.grade(null, S.EASY, T).i, 4);

console.log("review cards (SM-2 / Anki)");
const c = { d: T, i: 10, e: 250, r: 3, l: 0, t: "2026-11-22", f: "2026-11-01" };
eq("on time: Hard 12, Good 25, Easy 33", S.preview(c, T), [0, 12, 25, 33]);
eq("Hard lowers ease by 0.15", S.grade(c, S.HARD, T).e, 235);
eq("Good keeps ease", S.grade(c, S.GOOD, T).e, 250);
eq("Easy raises ease by 0.15", S.grade(c, S.EASY, T).e, 265);
const lap = S.grade(c, S.AGAIN, T);
eq("Again = lapse: due today, r=0, lapses+1, ease -0.2", [lap.d, lap.i, lap.r, lap.l, lap.e], [T, 0, 0, 1, 230]);
eq("relearn after a lapse uses the learning steps", S.preview(lap, T), [0, 1, 2, 4]);
eq("…and keeps the lowered ease", S.grade(lap, S.GOOD, T).e, 230);
eq("4 days late: Good uses (i + late/2) × ease, Easy (i + late) × ease × 1.3", S.preview(Object.assign({}, c, { d: "2026-11-28" }), T), [0, 12, 30, 46]);
eq("ease never below 1.30", S.grade({ d: T, i: 3, e: 131, r: 2, l: 4, t: "2026-11-29", f: "2026-11-01" }, S.AGAIN, T).e, 130);
eq("interval capped at 365 days", S.grade({ d: T, i: 300, e: 300, r: 9, l: 0, t: "2026-02-05", f: "2025-01-01" }, S.EASY, T).i, 365);
eq("small intervals still grow by at least a day (Hard >= i+1, Good >= Hard+1)", S.preview({ d: T, i: 1, e: 130, r: 1, l: 0, t: "2026-12-01", f: "2026-12-01" }, T), [0, 2, 3, 4]);
eq("grade() doesn't mutate its input", (S.grade(c, S.EASY, T), c.i), 10);

console.log("a run of Good answers (deterministic schedule)");
let card = null, day = T;
const ivls = [];
for (let k = 0; k < 7; k++) { card = S.grade(card, S.GOOD, day); ivls.push(card.i); day = card.d; }
eq("Good × 7 -> 2, 5, 13, 33, 83, 208, 365", ivls, [2, 5, 13, 33, 83, 208, 365]);

console.log("interval labels");
eq("fmtIvl", [0, 1, 6, 29, 30, 45, 200, 365, 500].map(S.fmtIvl), ["soon", "1d", "6d", "29d", "1mo", "1.5mo", "6.7mo", "1y", "1.4y"]);

console.log("queue");
const cards = {
  a: { d: "2026-11-30", i: 5, e: 250, r: 2, l: 0, t: "2026-11-25", f: "2026-11-20" },   // 2 days overdue
  b: { d: T, i: 2, e: 250, r: 1, l: 0, t: "2026-11-30", f: "2026-11-30" },              // due today
  c: { d: "2026-12-09", i: 9, e: 250, r: 3, l: 0, t: T, f: "2026-11-01" },              // not due
  d: { d: T, i: 0, e: 230, r: 0, l: 1, t: T, f: "2026-11-01" },                         // relearning (Again today)
  gone: { d: "2026-11-01", i: 1, e: 250, r: 1, l: 0, t: "2026-10-31", f: "2026-10-31" },  // un-starred: not in the wordbook
};
const q = S.queue(W("b", "c", "a", "new1", "d", "new2"), cards, T);
eq("order: most overdue first, then by interval, then new words in wordbook order", q.order, ["a", "d", "b", "new1", "new2"]);
eq("counts", [q.review, q.relearn, q.fresh, q.total], [2, 1, 2, 5]);
eq("words removed from the wordbook are not reviewed", q.order.includes("gone"), false);
const many = W(...Array.from({ length: 30 }, (_, i) => "w" + i));
eq("at most 20 new words a day", S.queue(many, {}, T).fresh, 20);
const started = {};
for (let i = 0; i < 15; i++) started["w" + i] = S.grade(null, S.GOOD, T);
eq("…counting the ones already started today", S.queue(many, started, T).fresh, 5);
eq("…and the quota is back tomorrow", S.queue(many, started, S.addDays(T, 1)).fresh, 15);
const fromLesson = many.concat([{ z: "饺子", p: "jiǎozi", e: "dumplings", n: "note1" }, { z: "菜单", p: "càidān", e: "menu", n: "note1" }]);
eq("lesson-note words come first among new words (backlog of 30)", S.queue(fromLesson, {}, T).order.slice(0, 3), ["饺子", "菜单", "w0"]);
eq("…still within the daily cap", S.queue(fromLesson, {}, T).fresh, 20);
eq("…and after due reviews", S.queue(W("a").concat(fromLesson.slice(-1)), { a: cards.a }, T).order, ["a", "菜单"]);
eq("duplicate wordbook entries count once", S.queue(W("x", "x"), {}, T).total, 1);
eq("empty wordbook", S.queue([], {}, T).total, 0);
eq("forecast: today's queue, then reviews per day", S.forecast(W("a", "b", "c", "new1"), cards, T, 8), [3, 0, 0, 0, 0, 0, 0, 1]);
eq("nextDue: earliest scheduled day", S.nextDue(W("c"), cards, T), { day: "2026-12-09", n: 1 });
eq("nextDue: words not started yet come tomorrow", S.nextDue(W("c", "zz"), cards, T), { day: "2026-12-03", n: 1 });
eq("nextDue: nothing scheduled", S.nextDue([], {}, T), null);

console.log("merge (local <-> cloud)");
const older = { d: "2026-12-05", i: 5, e: 250, r: 2, l: 0, t: "2026-11-30", f: "2026-11-01" };
const newerC = { d: "2026-12-04", i: 2, e: 230, r: 0, l: 1, t: T, f: "2026-11-01" };
eq("the card reviewed last wins, from either side", [S.merge({ a: older }, { a: newerC }).a, S.merge({ a: newerC }, { a: older }).a], [newerC, newerC]);
eq("same day: more reps wins", S.merge({ a: Object.assign({}, older, { t: T, r: 1 }) }, { a: Object.assign({}, older, { t: T, r: 3 }) }).a.r, 3);
eq("cards only on one side are kept", Object.keys(S.merge({ a: older }, { b: older })).sort(), ["a", "b"]);
eq("logs merge per day by the larger counts", S.mergeLog({ [T]: [5, 3, 2], "2026-12-01": [1, 1, 1] }, { [T]: [4, 4, 3] }), { [T]: [5, 4, 3], "2026-12-01": [1, 1, 1] });

console.log("log, streak, retention");
let log = {};
log = S.logGrade(log, T, false, S.GOOD);
log = S.logGrade(log, T, true, S.AGAIN);
log = S.logGrade(log, T, true, S.EASY);
eq("logGrade counts [all, review-phase, passed]", log[T], [3, 2, 1]);
eq("logStats retention", S.logStats({ [T]: [10, 8, 6], "2026-11-20": [4, 4, 4], "2026-10-01": [9, 9, 0] }, T, 30), { n: 14, r: 12, p: 10, ret: 83 });
eq("logStats 7-day window", S.logStats({ [T]: [10, 8, 6], "2026-11-25": [4, 4, 4], "2026-11-26": [3, 3, 3] }, T, 7).n, 13);
eq("no review-phase grades -> retention null", S.logStats({ [T]: [3, 0, 0] }, T, 30).ret, null);
const prog = { done: { "hsk1-a": "2026-11-29", "hsk1-b": "2026-11-30" }, rv: { "2026-12-01": [6, 2, 2], [T]: [0, 0, 0] } };
const days = S.studyDays(prog);
eq("study days = readings + review days (a day with 0 reviews doesn't count)", Object.keys(days).sort(), ["2026-11-29", "2026-11-30", "2026-12-01"]);
eq("streak continues from yesterday when today is still open", S.streak(days, T), 3);
eq("reviewing today extends it", S.streak(Object.assign({ [T]: 1 }, days), T), 4);
eq("a gap breaks it", S.streak(days, "2026-12-04"), 0);
eq("best streak", S.bestStreak({ "2026-11-01": 1, "2026-11-02": 1, "2026-11-05": 1, "2026-11-06": 1, "2026-11-07": 1 }), 3);

console.log("teacher summary");
const sum = S.summary(W("a", "b", "c", "d", "new1", "new2"), cards, { done: { x: "2026-12-01" }, rv: { [T]: [8, 6, 5], "2026-11-26": [4, 4, 2], "2026-10-01": [9, 9, 9] } }, T);
eq("summary fields", sum, { d: T, n: 6, o: 3, h: { "2026-12-09": 1 }, nw: 2, nt: 0, log: { [T]: [8, 6, 5], "2026-11-26": [4, 4, 2] }, st: 2, sd: T });
eq("teacher view the same day", S.fromSummary(sum, T), { due: 5, r7: 12, ret: 70, retN: 10, streak: 2, last: T, words: 6 });
const later = S.fromSummary(sum, "2026-12-08");
eq("six days later: new words count again, streak lapsed, older reviews roll off the 7 days", [later.due, later.r7, later.streak], [5, 8, 0]);
eq("a week later the scheduled review is due too", S.fromSummary(sum, "2026-12-09").due, 6);
eq("next day: streak still alive", S.fromSummary(sum, "2026-12-03").streak, 2);
eq("no summary -> null", S.fromSummary(undefined, T), null);

console.log(fails ? `\n${fails} of ${n} FAILED` : `\nall ${n} passed`);
process.exit(fails ? 1 : 0);
