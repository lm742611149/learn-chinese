// 听写 / 声调小游戏的判分(assets/games-core.js)单元测试 —— 纯函数,不需要模拟器、不放音频。
//   node tests/games.test.mjs
import G from "../assets/games-core.js";

let fails = 0, n = 0;
function eq(name, got, want) {
  n++;
  const a = JSON.stringify(got), b = JSON.stringify(want);
  const pass = a === b;
  if (!pass) fails++;
  console.log((pass ? "  ✓ " : "  ✗ ") + name + (pass ? "" : "\n      got  " + a + "\n      want " + b));
}
const item = (z, p) => ({ z, sy: G.sylls(z, p) });
const CM = { 在: "zài", 再: "zài", 是: "shì", 事: "shì", 试: "shì", 见: "jiàn", 件: "jiàn", 他: "tā", 她: "tā", 你: "nǐ", 好: "hǎo hào", 号: "hào" };
const v = (input, z, p) => { const r = G.check(input, item(z, p), CM); return [r.verdict, r.why]; };
const sts = (input, z, p) => G.check(input, item(z, p), CM).ans.map((a) => a.st);

console.log("tone marks <-> numbers");
eq("markSyl puts the mark on a / e first", [G.markSyl("hao", 3), G.markSyl("mei", 2), G.markSyl("xue", 2)], ["hǎo", "méi", "xué"]);
eq("markSyl: ou takes it on o, otherwise the last vowel", [G.markSyl("gou", 3), G.markSyl("gui", 4), G.markSyl("liu", 2), G.markSyl("lü", 4)], ["gǒu", "guì", "liú", "lǜ"]);
eq("markSyl: neutral and syllables without a vowel stay bare", [G.markSyl("ma", 5), G.markSyl("ng", 2)], ["ma", "ng"]);
eq("unmark", [G.unmark("hǎo"), G.unmark("lǜ"), G.unmark("ma")], [{ b: "hao", t: 3 }, { b: "lü", t: 4 }, { b: "ma", t: 5 }]);
eq("numbered (neutral gets no number, ü as v)", G.numbered(G.sylls("女儿们", "nǚ ér men")), "nv3 er2 men");
eq("sylls pairs characters with syllables", G.sylls("你好", "nǐ hǎo"), [{ h: "你", b: "ni", t: 3 }, { h: "好", b: "hao", t: 3 }]);

console.log("normalising what learners type");
eq("upper case, full-width letters and digits", [v("NǏ HǍO", "你好", "nǐ hǎo")[0], v("ｎｉ３ ｈａｏ３", "你好", "nǐ hǎo")[0]], ["ok", "ok"]);
eq("breve typed for the caron (ă for ǎ)", v("nĭ hăo", "你好", "nǐ hǎo")[0], "ok");
eq("combining marks (decomposed text)", v("nǐ hǎo", "你好", "nǐ hǎo")[0], "ok");
eq("spaces, apostrophes and run-together syllables don't matter", [v("nihao3", "你好", "nǐ hǎo")[0], v("ni3hao3", "你好", "nǐ hǎo")[0], v("  ni3 ,hao3 ", "你好", "nǐ hǎo")[0]],
  ["wrong", "ok", "ok"]);
eq("tone numbers: neutral as 5, 0 or nothing", [v("ma1ma5", "妈妈", "mā ma")[0], v("ma1ma0", "妈妈", "mā ma")[0], v("ma1ma", "妈妈", "mā ma")[0]], ["ok", "ok", "ok"]);
eq("a neutral syllable isn't marked down for any tone", v("ma1 ma1", "妈妈", "mā ma")[0], "ok");
eq("ü typed as v, u: or ü", [v("lv4", "绿", "lǜ")[0], v("lu:4", "绿", "lǜ")[0], v("lü4", "绿", "lǜ")[0], v("nv3er2", "女儿", "nǚ ér")[0]], ["ok", "ok", "ok", "ok"]);
eq("u typed for ü: half marks with a tip", v("lu4", "绿", "lǜ"), ["partial", "u"]);
eq("ju / qu / xu / yu are written with u", [v("qu4", "去", "qù")[0], v("xue2xi2", "学习", "xué xí")[0]], ["ok", "ok"]);
eq("apostrophe syllables: xi1'an1 and xī'ān", [v("xi1'an1", "西安", "xī ān")[0], v("xī'ān", "西安", "xī ān")[0]], ["ok", "ok"]);
eq("erhua: the r may be left out", [v("yi4dian3", "一点儿", "yì diǎn r")[0], v("yi4dian3r", "一点儿", "yì diǎn r")[0]], ["ok", "ok"]);

console.log("pinyin verdicts");
eq("all tones right", v("ni3 hao3", "你好", "nǐ hǎo"), ["ok", ""]);
eq("no tones at all = half marks", v("ni hao", "你好", "nǐ hǎo"), ["partial", "toneless"]);
eq("no tones: every syllable marked as missing its tone", sts("ni hao", "你好", "nǐ hǎo"), ["notone", "notone"]);
eq("toneless hint shows both spellings", G.check("ni hao", item("你好", "nǐ hǎo")).note, "Right sounds — add the tones for full marks: ni3 hao3 or nǐ hǎo.");
eq("a wrong tone = wrong, the syllable is pointed out", [v("ni4 hao3", "你好", "nǐ hǎo"), sts("ni4 hao3", "你好", "nǐ hǎo")], [["wrong", "tones"], ["tone", "ok"]]);
eq("some tones given, one missing = wrong", [v("wo3 ai4 ni", "我爱你", "wǒ ài nǐ"), sts("wo3 ai4 ni", "我爱你", "wǒ ài nǐ")], [["wrong", "tones"], ["ok", "ok", "notone"]]);
eq("two different tones on one syllable = wrong", v("nǐ4 hao3", "你好", "nǐ hǎo")[0], "wrong");
eq("different sounds = wrong, aligned syllable by syllable", [v("wo3 ai4 ta1", "我爱你", "wǒ ài nǐ"), sts("wo3 ai4 ta1", "我爱你", "wǒ ài nǐ")], [["wrong", "letters"], ["ok", "ok", "miss"]]);
eq("diff: a missing syllable", sts("wo3 ni3", "我爱你", "wǒ ài nǐ"), ["ok", "miss", "ok"]);
eq("diff: an extra syllable shows as struck in the learner's row",
  G.check("wo3 hen3 ai4 ni3", item("我爱你", "wǒ ài nǐ")).you.map((y) => y.txt + ":" + y.st), ["wǒ:ok", "hěn:bad", "ài:ok", "nǐ:ok"]);
eq("diff: a wrong tone in a longer wrong answer", sts("wo4 ai4", "我爱你", "wǒ ài nǐ"), ["tone", "ok", "miss"]);
eq("nonsense letters don't crash and score 0", G.check("qqqq zzz", item("你好", "nǐ hǎo")).score, 0);
eq("empty answer", v("   ", "你好", "nǐ hǎo"), ["empty", "empty"]);
eq("scores: ok 1, partial .5, wrong 0", [G.check("ni3hao3", item("你好", "nǐ hǎo")).score, G.check("nihao", item("你好", "nǐ hǎo")).score, G.check("ta", item("你好", "nǐ hǎo")).score], [1, 0.5, 0]);

console.log("tone changes (sandhi) in dictation");
eq("3+3 written as said (ní hǎo) or as in the dictionary (nǐ hǎo)", [v("ni2 hao3", "你好", "nǐ hǎo")[0], v("ni3 hao3", "你好", "nǐ hǎo")[0]], ["ok", "ok"]);
eq("3+3 can't be anything else", v("ni1 hao3", "你好", "nǐ hǎo")[0], "wrong");
eq("3-3-3 run: the first two may rise", v("wo2 hen2 hao3", "我很好", "wǒ hěn hǎo")[0], "ok");
eq("一 as said (yí ge) or dictionary (yī ge)", [v("yi2 ge4", "一个", "yí ge")[0], v("yi1 ge4", "一个", "yí ge")[0], v("yi4 ge4", "一个", "yí ge")[0]], ["ok", "ok", "wrong"]);
eq("不 as said (bú shì) or dictionary (bù shì)", [v("bu2 shi4", "不是", "bú shì")[0], v("bu4 shi4", "不是", "bú shì")[0], v("bu3 shi4", "不是", "bú shì")[0]], ["ok", "ok", "wrong"]);
eq("a right 3+3 answer explains how it's said", G.check("ni3hao3", item("你好", "nǐ hǎo")).note.includes("said ní hǎo"), true);

console.log("characters");
eq("exact characters", v("你好", "你好", "nǐ hǎo"), ["ok", ""]);
eq("punctuation and spaces ignored", v("你 好！", "你好", "nǐ hǎo")[0], "ok");
eq("sentence: punctuation in the target ignored too", G.check("我喜欢苹果也喜欢米饭", { z: "我喜欢苹果，也喜欢米饭。", sy: G.sylls("我喜欢苹果，也喜欢米饭。", "wǒ xǐ huan píng guǒ yě xǐ huan mǐ fàn") }).verdict, "ok");
eq("a wrong character = wrong, marked", [v("你号", "你好", "nǐ hǎo"), sts("你号", "你好", "nǐ hǎo")], [["wrong", "chars"], ["ok", "miss"]]);
eq("same sound, different character = half (homophone)", [v("再见", "在见", "zài jiàn"), sts("再见", "在见", "zài jiàn")], [["partial", "homophone"], ["homo", "ok"]]);
eq("a one-character word: a homophone is right (you can't hear the difference)", v("事", "是", "shì"), ["ok", "homophone"]);
eq("homophone needs the same tone, not just the letters", v("你号", "你好", "nǐ hǎo")[0], "wrong");
eq("a character with several readings counts any of them", v("好", "号", "hào")[0], "ok");
eq("missing character", sts("我你", "我爱你", "wǒ ài nǐ"), ["ok", "miss", "ok"]);
eq("extra character struck in the learner's row", G.check("我很爱你", item("我爱你", "wǒ ài nǐ")).you.map((y) => y.st), ["ok", "bad", "ok", "ok"]);
eq("characters win when the answer mixes characters and letters", G.check("你hao", item("你好", "nǐ hǎo")).mode, "han");
eq("IME leftovers: half-width + full-width mix still read", v("ｎｉ3ｈａｏ3", "你好", "nǐ hǎo")[0], "ok");

console.log("tone game");
const S = (z, p) => G.sylls(z, p);
eq("single syllable right / wrong", [G.toneCheck(S("妈", "mā"), [1]).ok, G.toneCheck(S("妈", "mā"), [2]).ok], [true, false]);
eq("each syllable judged", G.toneCheck(S("老师", "lǎo shī"), [3, 4]).each, [true, false]);
eq("neutral tone is 5", G.toneCheck(S("妈妈", "mā ma"), [1, 5]).ok, true);
eq("words level: 3+3 accepts what you hear (2 3) and what's written (3 3)", [G.toneCheck(S("你好", "nǐ hǎo"), [2, 3]).ok, G.toneCheck(S("你好", "nǐ hǎo"), [3, 3]).ok], [true, true]);
eq("tone-change level: only what's said counts for 3+3", [G.toneCheck(S("你好", "nǐ hǎo"), [2, 3], true).ok, G.toneCheck(S("你好", "nǐ hǎo"), [3, 3], true).ok], [true, false]);
eq("tone-change level: 一个 = yí ge, not yī", [G.toneCheck(S("一个", "yí ge"), [2, 5], true).ok, G.toneCheck(S("一个", "yí ge"), [1, 5], true).ok], [true, false]);
eq("tone-change level: 不是 = bú shì", [G.toneCheck(S("不是", "bú shì"), [2, 4], true).ok, G.toneCheck(S("不是", "bú shì"), [4, 4], true).ok], [true, false]);
eq("words level: 一 / 不 also accept the dictionary tone", [G.toneCheck(S("一个", "yí ge"), [1, 5]).ok, G.toneCheck(S("不是", "bú shì"), [4, 4]).ok], [true, true]);
eq("want = tones as said; alt = dictionary tones", [G.toneCheck(S("你好", "nǐ hǎo"), [3, 3]).want, G.toneCheck(S("你好", "nǐ hǎo"), [3, 3]).alt], [[2, 3], [3, 3]]);
eq("no alt when nothing changes", G.toneCheck(S("老师", "lǎo shī"), [3, 1]).alt, null);
eq("spoken: 3-3-3 -> 2-2-3", G.spoken(S("我很好", "wǒ hěn hǎo")), [2, 2, 3]);
eq("citation tones of 一 / 不", [G.citation(S("一样", "yí yàng")), G.citation(S("不错", "bú cuò"))], [[1, 4], [4, 4]]);

console.log("tone-change explanations");
const k = (z, p) => (G.sandhi(S(z, p)) || {}).k || null;
eq("which change a word shows", [k("你好", "nǐ hǎo"), k("一样", "yí yàng"), k("一天", "yì tiān"), k("一月", "yī yuè"), k("不是", "bú shì"), k("不好", "bù hǎo"), k("老师", "lǎo shī")],
  ["33", "yi4", "yi", "yi1", "bu4", "bu", null]);
eq("一个: says 个 is a 4th tone underneath", G.sandhi(S("一个", "yí ge")).text.includes("4th tone underneath"), true);
eq("3+3 text spells it out", G.sandhi(S("可以", "kě yǐ")).text, "Two 3rd tones together are hard to say, so the first one rises like a 2nd: kě yǐ is said ké yǐ.");

console.log("splitting a wordbook word's pinyin");
eq("run-together pinyin cut to the character count", G.splitPinyin("nǐhǎo", 2), "nǐ hǎo");
eq("spaced pinyin kept", G.splitPinyin("měi ge rén", 3), "měi ge rén");
eq("apostrophe", G.splitPinyin("Xī'ān", 2), "xī ān");
eq("ambiguous letters follow the count (xian, 2 -> xi an)", [G.splitPinyin("xian", 1), G.splitPinyin("xian", 2)], ["xian", "xi an"]);
eq("tone numbers work too", G.splitPinyin("ni3hao3", 2), "nǐ hǎo");
eq("can't be cut -> null", [G.splitPinyin("zzz", 1), G.splitPinyin("nǐhǎo", 5), G.splitPinyin("你好", 2)], [null, null, null]);

console.log("segmenting typed pinyin (no target)");
const seg = (s) => G.segment(G.parse(s)).map((x) => x.b + (x.t || ""));
eq("fewest penalties, then fewest syllables", [seg("xian"), seg("xi'an"), seg("zhongguo"), seg("tiananmen")], [["xian"], ["xi", "an"], ["zhong", "guo"], ["tian", "an", "men"]]);
eq("digits close a syllable", seg("ni3hao3"), ["ni3", "hao3"]);
eq("marks stay with their syllable", seg("zhōngguó"), ["zhong1", "guo2"]);

console.log("tone contours");
eq("Chao pitch shapes", [G.contour(1), G.contour(2), G.contour(4)], [[5, 5], [3, 5], [5, 1]]);
eq("3rd tone dips then rises", G.contour(3)[0] > G.contour(3)[1] && G.contour(3)[3] > G.contour(3)[1], true);
eq("neutral sits after the tone before it", [G.contour(5, 1), G.contour(5, 3), G.contour(5, 4)], [[2], [4], [1.5]]);

console.log("tone combinations");
const sy = (z, p) => G.sylls(z, p);
eq("pattern = tones as the site writes them", [G.patternOf(sy("你好", "nǐ hǎo")), G.patternOf(sy("一个", "yí ge")), G.patternOf(sy("妈妈", "mā ma"))], ["3-3", "2-5", "1-5"]);
eq("heard: 3+3 -> 2+3, 3-3-3 -> 2-2-3, others unchanged", [G.heardKey("3-3"), G.heardKey("3-3-3"), G.heardKey("3-4"), G.heardKey("2-3")], ["2-3", "2-2-3", "3-4", "2-3"]);
eq("shapes: half third before another tone, full third at the end", G.shapes("3-4").map((p) => p.length), [3, 2]);
eq("shapes: 3+3 drawn as 2+3", G.shapes("3-3"), [[3, 5], [2, 1, 1.2, 4]]);
eq("shapes: neutral after a half third sits high", G.shapes("3-5")[1], [4]);
eq("patOk: own key, and the one it sounds like", [G.patOk(sy("你好", "nǐ hǎo"), "3-3"), G.patOk(sy("你好", "nǐ hǎo"), "2-3"), G.patOk(sy("没有", "méi yǒu"), "3-3"), G.patOk(sy("没有", "méi yǒu"), "3-2")], [true, true, true, false]);
const ALL2 = []; for (const a of [1, 2, 3, 4]) for (const b of [1, 2, 3, 4, 5]) ALL2.push(a + "-" + b);
let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const o1 = G.patOptions(sy("没有", "méi yǒu"), ["2-3", "3-2", "3-3"], ALL2, 4, rnd);
eq("options: 4, answer included, no sound-alike (3-3 for a 2-3 word)", [o1.length, o1.includes("2-3"), o1.includes("3-3"), o1.includes("3-2")], [4, true, false, true]);
const o2 = G.patOptions(sy("你好", "nǐ hǎo"), ["3-3", "2-3"], ALL2, 4, rnd);
eq("options for 3+3 never offer 2+3 too", [o2.includes("3-3"), o2.includes("2-3"), new Set(o2).size], [true, false, 4]);
const o3 = G.patOptions(sy("妈妈", "mā ma"), [], ALL2, 4, rnd);
eq("options: nearest patterns fill in when none chosen", o3.filter((k) => k !== "1-5").every((k) => k[0] === "1" || k[2] === "5"), true);
eq("options: only the same length", G.patOptions(sy("你", "nǐ"), ["1", "2-3", "4"], ["1", "2", "3", "4"], 4, rnd).every((k) => k.length === 1), true);
const st = {};
G.patStat(st, "2-3", true); G.patStat(st, "2-3", false, "3-2"); G.patStat(st, "2-3", false, "3-2"); G.patStat(st, "1-1", true);
eq("patStat counts right / asked / mix-ups", st["2-3"], [1, 3, { "3-2": 2 }]);
eq("patWeak: worst first, with what it was taken for", G.patWeak(st).map((r) => [r.k, r.pct, r.mix]), [["2-3", 33, [["3-2", 2]]], ["1-1", 100, []]]);
eq("patWeak: min asked", G.patWeak(st, 2).map((r) => r.k), ["2-3"]);
eq("pairKey: the tones that differ", [G.pairKey(sy("买", "mǎi"), sy("卖", "mài")), G.pairKey(sy("九点", "jiǔ diǎn"), sy("酒店", "jiǔ diàn")), G.pairKey(sy("汤", "tāng"), sy("糖", "táng"))], ["3|4", "3|4", "1|2"]);

console.log("\n" + (n - fails) + " / " + n + " passed" + (fails ? " — " + fails + " FAILED" : ""));
process.exit(fails ? 1 : 0);
