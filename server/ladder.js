'use strict';
// The word ladder break card: get from one four-letter word to another by changing one letter at a time, each step a real
// word. One ladder a day, the same for everyone, made from the date alone: a start word and an end word 4 or 5 steps apart
// in the word list below (so it can always be done in that many). Steps are checked against the same list.
const { rng, shuffle, dayNum } = require('./sudoku.js');

// common four-letter words (plain, everyday ones; nothing rude)
const WORDS4 = (
  'able ache acid aged also area army away baby back bake bald ball band bank bare bark barn base bath bead beak beam bean bear beat beef been beer bell belt bend bent best bike bill bind bird bite blew blow blue blur boat body boil bold bolt bone book boom boot bore born boss both bowl ' +
  'brag bred brew brim buck bulb bulk bull bump burn bush busy buzz cage cake calf call calm came camp cane cape card care cart case cash cast cave cell cent chat chef chin chip chop cite city clam clap claw clay clip clog club clue coal coat code coil coin cold colt comb come cone cook cool cope ' +
  'copy cord core cork corn cost cosy cove crab crew crib crop crow cube cuff cure curl cute dame damp dare dark dart dash data date dawn days dead deaf deal dean dear debt deck deed deep deer desk dial dice diet dime dine dirt dish dive dock does dome done door dose dove down drag draw drew drip ' +
  'drop drum duck dude dull dune dust duty each earn ease east easy edge else even ever exit face fact fade fail fair fake fall fame fare farm fast fate fear feed feel feet fell felt fern file fill film find fine fire firm fish fist five flag flap flat flaw fled flew flip flow foal foam fold folk ' +
  'fond font food fool foot fork form fort foul four fowl free frog from fuel full fume fund fuse gain gale game gang gaps gate gave gaze gear gift girl give glad glow glue goal goat goes gold golf gone good gown grab gray grew grid grim grin grip grow gulf gull gust hail hair half hall halt hand ' +
  'hang hard hare harm harp hate haul have hawk haze hazy head heal heap hear heat heel held hell helm help herb herd here hero hide high hike hill hint hire hold hole holy home hood hoof hook hope horn hose host hour huge hull hump hung hunt hurt hush hymn icon idea inch into iron item ' +
  'jade jail jazz jeep jest jobs join joke jolt jump june junk jury just keen keep kept kick kids kind king kiss kite knee knew knit knob knot know lace lack lady laid lake lamb lamp land lane lard last late lawn lazy lead leaf leak lean leap left lend lens less lick lied life lift like lily limb ' +
  'lime line link lion list live load loaf loan lock loft logo lone long look loop lord lose loss lost loud love luck lump lung lure lush made mail main make male mall malt mane many mare mark mask mass mast mate math maze meal mean meat meet melt memo mend menu mere mesh mess mice mild mile ' +
  'milk mill mind mine mint miss mist mitt moan moat mock mode mold mole mood moon more moss most moth move much mule must mute nail name navy near neat neck need nest news next nice nine node none noon norm nose note noun nuts oath oats obey odds once ones only onto open oval oven over pace ' +
  'pack page paid pail pain pair pale palm pane park part pass past path pave peak pear peas peek peel peer pent pest pick pier pile pill pine pink pint pipe pity plan play plea plot plow plug plum plus poem poet pole poll pond pony pool poor pope pork port pose post pour pray prey prop pull ' +
  'pump pure push quit quiz race rack raft rage raid rail rain rake ramp rang rank rare rash rate rave read real reap rear reed reef rein rely rent rest rice rich ride ring rink riot ripe rise risk road roam roar robe rock rode role roll roof room root rope rose rosy rude rule rung rush rust ' +
  'sack safe sage said sail sake sale salt same sand sane sang sank save scan scar seal seam seat seed seek seem seen self sell send sent shed ship shoe shop shot show shut sick side sift sigh sign silk sing sink site size skin skip slab slam slap sled slid slim slip slot slow snap snow soak ' +
  'soap soar sock soda sofa soft soil sold sole solo some song soon sore sort soul soup sour span spin spot star stay stem step stew stir stop such suit sung sunk sure surf swan swap sway swim tack tact tail take tale talk tall tame tank tape task team tear tell tend tent term test text than ' +
  'that them then they thin this thus tick tide tidy tied tier tile till time tint tiny tire toad told toll tone tool tops tore torn toss tour town trap tray tree trim trip true tube tuck tune turn twin type unit upon used user vane vary vase vast veil vein vent verb very vest view vine visa ' +
  'void vote wade wage wail wait wake walk wall wand want ward warm warn wash wave wavy weak wear weed week well went were west what when whip wide wife wild will wilt wind wine wing wink wipe wire wise wish with woke wolf wood wool word wore work worm worn wrap yard yarn year yell yoga ' +
  'yolk your zero zone zoom bait bass bats beds bees bets bins bite bold bows boys buds bugs buns cans caps cars cats cows cups cuts dads dogs dots eggs ends eyes fans fins fits fogs foxs gems hams hats hens hips hogs hugs huts jams jars jets jogs keys kits labs laps legs lids lips logs maps ' +
  'mats mops mugs nets nods owls pads pals pans pats paws pegs pens pets pies pigs pins pits pots pups rags rats rays ribs rims rods rows rubs rugs runs sags saws sets sips sits sobs sons subs suns tabs tags taps tens tins tips toes tons toys tubs tugs vans wags webs wigs wins yaks yams'
).split(' ').filter((w) => /^[a-z]{4}$/.test(w) && w !== 'foxs');
const SET = new Set(WORDS4);
const LIST = [...SET];
const oneApart = (a, b) => { let n = 0; for (let i = 0; i < 4; i++) if (a[i] !== b[i] && ++n > 1) return false; return n === 1; };
// each word's neighbors (one letter different), worked out once
const NEXT = new Map(LIST.map((w) => [w, []]));
{ const byMask = new Map();
  for (const w of LIST) for (let i = 0; i < 4; i++) { const k = w.slice(0, i) + '_' + w.slice(i + 1); if (!byMask.has(k)) byMask.set(k, []); byMask.get(k).push(w); }
  for (const g of byMask.values()) for (const a of g) for (const b of g) if (a !== b) NEXT.get(a).push(b); }
// the fewest steps from a to b, as the words in between (null if there's no way)
function shortest(a, b) {
  if (a === b) return [a];
  const prev = new Map([[a, null]]), todo = [a];
  while (todo.length) { const w = todo.shift(); for (const n of NEXT.get(w) || []) { if (prev.has(n)) continue; prev.set(n, w); if (n === b) { const path = [b]; let k = w; while (k) { path.unshift(k); k = prev.get(k); } return path; } todo.push(n); } }
  return null;
}
const cache = new Map();
function ofDay(d) {
  if (cache.has(d)) return cache.get(d);
  const plain = (w) => !w.endsWith('s');   // start and end on a plain word, not a plural
  const r = rng(dayNum(d) * 2654435761 + 71), starts = shuffle(LIST.filter(plain), r);
  let out = null;
  for (const a of starts) {
    const dist = new Map([[a, 0]]), todo = [a];   // everything within 5 steps of the start
    while (todo.length) { const w = todo.shift(), k = dist.get(w); if (k === 5) continue; for (const n of NEXT.get(w)) if (!dist.has(n)) { dist.set(n, k + 1); todo.push(n); } }
    const far = [...dist].filter(([w, k]) => (k === 4 || k === 5) && plain(w)).map(([w]) => w);
    if (far.length) { const b = far[Math.floor(r() * far.length)]; out = { from: a, to: b, best: shortest(a, b) }; break; }
  }
  if (cache.size > 8) cache.clear(); cache.set(d, out); return out;
}
module.exports = { WORDS4: SET, oneApart, shortest, ofDay };
