// Bangladesh district from a free-text address (English, Bangla, typos, city areas).
// Pure: no network, no database. The admin panel keeps a copy in src/lib/bdDistrict.ts;
// change both together. Names follow the storefront checkout list (Chattogram, Cumilla, Bogura...).

type DistrictEntry = { en: string; bn: string; aliases?: string[]; bnAliases?: string[] };

export const BD_DISTRICTS: DistrictEntry[] = [
  { en: 'Bagerhat', bn: 'বাগেরহাট' },
  { en: 'Bandarban', bn: 'বান্দরবান' },
  { en: 'Barguna', bn: 'বরগুনা' },
  { en: 'Barishal', bn: 'বরিশাল', aliases: ['barisal'] },
  { en: 'Bhola', bn: 'ভোলা' },
  { en: 'Bogura', bn: 'বগুড়া', aliases: ['bogra', 'bagura'] },
  { en: 'Brahmanbaria', bn: 'ব্রাহ্মণবাড়িয়া', aliases: ['b baria', 'bbaria', 'brahman baria', 'brahmonbaria'], bnAliases: ['ব্রাহ্মণ বাড়িয়া', 'বি বাড়িয়া'] },
  { en: 'Chapai Nawabganj', bn: 'চাঁপাইনবাবগঞ্জ', aliases: ['chapainawabganj', 'chapai', 'chapai nababganj', 'chapainababganj'], bnAliases: ['চাঁপাই নবাবগঞ্জ', 'চাপাইনবাবগঞ্জ', 'চাঁপাই'] },
  { en: 'Chandpur', bn: 'চাঁদপুর', bnAliases: ['চাদপুর'] },
  { en: 'Chattogram', bn: 'চট্টগ্রাম', aliases: ['chittagong', 'ctg', 'chottogram', 'chatogram', 'chittagang'], bnAliases: ['চিটাগাং', 'চট্রগ্রাম'] },
  { en: 'Chuadanga', bn: 'চুয়াডাঙ্গা', aliases: ['chuadanga'] },
  { en: "Cox's Bazar", bn: 'কক্সবাজার', aliases: ['coxs bazar', 'cox bazar', 'coxsbazar', 'coxbazar', 'coxs bazaar'], bnAliases: ['কক্স বাজার'] },
  { en: 'Cumilla', bn: 'কুমিল্লা', aliases: ['comilla', 'cumila', 'comila', 'kumilla'] },
  { en: 'Dhaka', bn: 'ঢাকা', aliases: ['dacca'] },
  { en: 'Dinajpur', bn: 'দিনাজপুর' },
  { en: 'Faridpur', bn: 'ফরিদপুর' },
  { en: 'Feni', bn: 'ফেনী', bnAliases: ['ফেনি'] },
  { en: 'Gaibandha', bn: 'গাইবান্ধা' },
  { en: 'Gazipur', bn: 'গাজীপুর', aliases: ['gajipur'], bnAliases: ['গাজিপুর'] },
  { en: 'Gopalganj', bn: 'গোপালগঞ্জ' },
  { en: 'Habiganj', bn: 'হবিগঞ্জ', aliases: ['hobiganj'] },
  { en: 'Jamalpur', bn: 'জামালপুর' },
  { en: 'Jashore', bn: 'যশোর', aliases: ['jessore', 'josore', 'jasore'] },
  { en: 'Jhalokati', bn: 'ঝালকাঠি', aliases: ['jhalakathi', 'jhalakati', 'jhalokathi'] },
  { en: 'Jhenaidah', bn: 'ঝিনাইদহ', aliases: ['jhenidah', 'jhinaidah', 'jhenaidaha'] },
  { en: 'Joypurhat', bn: 'জয়পুরহাট', aliases: ['jaipurhat'] },
  { en: 'Khagrachari', bn: 'খাগড়াছড়ি', aliases: ['khagrachhari', 'khagrachori'] },
  { en: 'Khulna', bn: 'খুলনা' },
  { en: 'Kishoreganj', bn: 'কিশোরগঞ্জ', aliases: ['kishorganj'] },
  { en: 'Kurigram', bn: 'কুড়িগ্রাম' },
  { en: 'Kushtia', bn: 'কুষ্টিয়া', aliases: ['kustia', 'kushtiya'] },
  { en: 'Lakshmipur', bn: 'লক্ষ্মীপুর', aliases: ['laxmipur', 'lokkhipur', 'lakhipur', 'lakshipur'], bnAliases: ['লক্ষীপুর'] },
  { en: 'Lalmonirhat', bn: 'লালমনিরহাট' },
  { en: 'Madaripur', bn: 'মাদারীপুর', bnAliases: ['মাদারিপুর'] },
  { en: 'Magura', bn: 'মাগুরা' },
  { en: 'Manikganj', bn: 'মানিকগঞ্জ' },
  { en: 'Meherpur', bn: 'মেহেরপুর' },
  { en: 'Moulvibazar', bn: 'মৌলভীবাজার', aliases: ['maulvibazar', 'moulvi bazar', 'moulovibazar', 'maulvi bazar'], bnAliases: ['মৌলভী বাজার'] },
  { en: 'Munshiganj', bn: 'মুন্সিগঞ্জ', bnAliases: ['মুন্সীগঞ্জ'] },
  { en: 'Mymensingh', bn: 'ময়মনসিংহ', aliases: ['mymensing', 'moymonsingh', 'maymansingh'] },
  { en: 'Naogaon', bn: 'নওগাঁ', aliases: ['naoga', 'nowgaon', 'nougaon', 'naogoan'], bnAliases: ['নওগা'] },
  { en: 'Narail', bn: 'নড়াইল' },
  { en: 'Narayanganj', bn: 'নারায়ণগঞ্জ', aliases: ['narayangang', 'naraynganj', 'narayanganj'], bnAliases: ['নারায়নগঞ্জ'] },
  { en: 'Narsingdi', bn: 'নরসিংদী', aliases: ['narshingdi', 'norshingdi', 'narsindi'], bnAliases: ['নরসিংদি'] },
  { en: 'Natore', bn: 'নাটোর' },
  { en: 'Netrokona', bn: 'নেত্রকোনা', aliases: ['netrakona', 'netrokona'] },
  { en: 'Nilphamari', bn: 'নীলফামারী', bnAliases: ['নিলফামারী'] },
  { en: 'Noakhali', bn: 'নোয়াখালী', bnAliases: ['নোয়াখালি'] },
  { en: 'Pabna', bn: 'পাবনা' },
  { en: 'Panchagarh', bn: 'পঞ্চগড়', aliases: ['panchagar', 'ponchogor', 'panchagor'] },
  { en: 'Patuakhali', bn: 'পটুয়াখালী' },
  { en: 'Pirojpur', bn: 'পিরোজপুর' },
  { en: 'Rajbari', bn: 'রাজবাড়ী', bnAliases: ['রাজবাড়ি'] },
  { en: 'Rajshahi', bn: 'রাজশাহী', aliases: ['rajshahi'], bnAliases: ['রাজশাহি'] },
  { en: 'Rangamati', bn: 'রাঙামাটি', bnAliases: ['রাঙ্গামাটি'] },
  { en: 'Rangpur', bn: 'রংপুর' },
  { en: 'Satkhira', bn: 'সাতক্ষীরা', bnAliases: ['সাতক্ষিরা'] },
  { en: 'Shariatpur', bn: 'শরীয়তপুর', aliases: ['shariyatpur', 'soriotpur'], bnAliases: ['শরিয়তপুর'] },
  { en: 'Sherpur', bn: 'শেরপুর' },
  { en: 'Sirajganj', bn: 'সিরাজগঞ্জ' },
  { en: 'Sunamganj', bn: 'সুনামগঞ্জ' },
  { en: 'Sylhet', bn: 'সিলেট', aliases: ['silhet', 'silet', 'sylet'] },
  { en: 'Tangail', bn: 'টাঙ্গাইল', bnAliases: ['টাংগাইল'] },
  { en: 'Thakurgaon', bn: 'ঠাকুরগাঁও', bnAliases: ['ঠাকুরগাও'] },
];

// Areas, towns and upazilas that belong to exactly one district. Names shared by two districts
// (Mirzapur, Daulatpur, Kotwali, Nabinagar, Nawabganj, Sreepur...) are left out on purpose.
const AREAS: Record<string, string[]> = {
  Dhaka: [
    'mirpur', 'uttara', 'dhanmondi', 'banasree', 'banashree', 'bonosree', 'banasri', 'rampura', 'gulshan', 'banani', 'baridhara',
    'mohammadpur', 'mohammedpur', 'badda', 'bashundhara', 'basundhara', 'khilgaon', 'basabo', 'bashabo', 'sabujbag', 'sobujbag',
    'motijheel', 'paltan', 'ramna', 'tejgaon', 'farmgate', 'kafrul', 'shyamoli', 'shamoli', 'lalbagh', 'jatrabari',
    'demra', 'keraniganj', 'savar', 'dhamrai', 'aftabnagar', 'kamrangirchar', 'malibagh', 'moghbazar', 'mogbazar', 'mohakhali',
    'wari', 'shewrapara', 'pallabi', 'khilkhet', 'uttarkhan', 'dakshinkhan', 'azimpur', 'hazaribagh', 'kalabagan', 'gendaria',
    'nikunja', 'adabor', 'agargaon', 'kazipara', 'postogola', 'madartek', 'shantinagar', 'siddheswari', 'segunbagicha',
    'mugda', 'shahjahanpur', 'shajahanpur', 'kakrail', 'eskaton', 'kathalbagan', 'jigatola', 'zigatola', 'rayerbazar',
    'chankharpul', 'sutrapur', 'bangshal', 'shyampur', 'newajbag', 'nawabbag', 'kadamtali', 'dohar', 'ashulia',
    'nilkhet', 'panthapath', 'bijoy sarani', 'sher e bangla nagar', 'mohakhali dohs', 'banani dohs', 'mirpur dohs',
    'purbachal', 'vatara', 'bhatara', 'notun bazar', 'merul badda', 'khilgaon', 'goran', 'meradia', 'tikatuli', 'dholaikhal',
    'puran dhaka', 'old dhaka', 'kuril', 'kawla', 'diabari', 'abdullahpur', 'beraid', 'hatirjheel',
    'মিরপুর', 'উত্তরা', 'ধানমন্ডি', 'বনশ্রী', 'রামপুরা', 'গুলশান', 'বনানী', 'বারিধারা', 'মোহাম্মদপুর', 'বাড্ডা', 'বসুন্ধরা',
    'খিলগাঁও', 'বাসাবো', 'সবুজবাগ', 'মতিঝিল', 'পল্টন', 'রমনা', 'তেজগাঁও', 'ফার্মগেট', 'কাফরুল', 'শ্যামলী', 'লালবাগ',
    'যাত্রাবাড়ী', 'যাত্রাবাড়ি', 'ডেমরা', 'কেরানীগঞ্জ', 'সাভার', 'ধামরাই', 'আফতাবনগর', 'কামরাঙ্গীরচর', 'কামরাঙ্গিরচর',
    'মালিবাগ', 'মগবাজার', 'মহাখালী', 'ওয়ারী', 'শেওড়াপাড়া', 'পল্লবী', 'খিলক্ষেত', 'আজিমপুর', 'হাজারীবাগ', 'কলাবাগান',
    'গেন্ডারিয়া', 'নিকুঞ্জ', 'আদাবর', 'আগারগাঁও', 'কাজীপাড়া', 'মুগদা', 'শাহজাহানপুর', 'কাকরাইল', 'আশুলিয়া', 'দোহার',
    'ভাটারা', 'পুরান ঢাকা',
  ],
  Gazipur: ['tongi', 'kaliakair', 'kapasia', 'board bazar', 'konabari', 'kashimpur', 'টঙ্গী', 'কালিয়াকৈর', 'কাপাসিয়া', 'কোনাবাড়ী'],
  Narayanganj: ['sonargaon', 'rupganj', 'fatullah', 'siddhirganj', 'araihazar', 'chashara', 'সোনারগাঁও', 'সোনারগাঁ', 'রূপগঞ্জ', 'ফতুল্লা', 'সিদ্ধিরগঞ্জ', 'আড়াইহাজার'],
  Chattogram: [
    'halishahar', 'halishahor', 'agrabad', 'pahartali', 'panchlaish', 'nasirabad', 'rangunia', 'patiya', 'hathazari', 'sitakunda',
    'mirsharai', 'bayezid', 'chandgaon', 'bahaddarhat', 'anwara', 'boalkhali', 'raozan', 'fatikchhari', 'satkania', 'banshkhali',
    'sandwip', 'khulshi', 'patenga', 'chandanaish',
    'হালিশহর', 'আগ্রাবাদ', 'পাহাড়তলী', 'পাঁচলাইশ', 'রাঙ্গুনিয়া', 'রাঙুনিয়া', 'পটিয়া', 'হাটহাজারী', 'সীতাকুণ্ড', 'মীরসরাই',
    'বায়েজিদ', 'চান্দগাঁও', 'বহদ্দারহাট', 'আনোয়ারা', 'বোয়ালখালী', 'রাউজান', 'ফটিকছড়ি', 'সাতকানিয়া', 'বাঁশখালী', 'সন্দ্বীপ',
    'পতেঙ্গা', 'খুলশী', 'চন্দনাইশ',
  ],
  Mymensingh: ['bhaluka', 'trishal', 'muktagacha', 'gafargaon', 'ভালুকা', 'ত্রিশাল', 'মুক্তাগাছা', 'গফরগাঁও'],
  Sylhet: ['bishwanath', 'biswanath', 'zindabazar', 'ambarkhana', 'beanibazar', 'golapganj', 'jaintiapur', 'kanaighat', 'shahjalal upashahar', 'বিশ্বনাথ', 'জিন্দাবাজার', 'আম্বরখানা', 'বিয়ানীবাজার', 'গোলাপগঞ্জ', 'জৈন্তাপুর', 'কানাইঘাট'],
  Brahmanbaria: ['ashuganj', 'sarail', 'akhaura', 'bancharampur', 'banchharampur', 'bancarampur', 'বাঞ্ছারামপুর', 'আশুগঞ্জ', 'সরাইল', 'আখাউড়া'],
  Cumilla: ['chandina', 'daudkandi', 'laksam', 'chauddagram', 'debidwar', 'homna', 'muradnagar', 'barura', 'চান্দিনা', 'দাউদকান্দি', 'লাকসাম', 'চৌদ্দগ্রাম', 'দেবিদ্বার', 'হোমনা', 'মুরাদনগর', 'বরুড়া'],
  Chandpur: ['hajiganj', 'hajigonj', 'matlab', 'faridganj', 'হাজীগঞ্জ', 'মতলব', 'ফরিদগঞ্জ'],
  Sirajganj: ['raiganj', 'shahjadpur', 'ullapara', 'belkuchi', 'রায়গঞ্জ', 'শাহজাদপুর', 'উল্লাপাড়া', 'বেলকুচি'],
  Netrokona: ['mohanganj', 'মোহনগঞ্জ'],
  Noakhali: ['maijdee', 'maijdi', 'begumganj', 'chowmuhani', 'chaumuhani', 'senbag', 'মাইজদী', 'বেগমগঞ্জ', 'চৌমুহনী', 'সেনবাগ'],
  "Cox's Bazar": ['teknaf', 'ukhiya', 'chakaria', 'টেকনাফ', 'উখিয়া', 'চকরিয়া'],
  Feni: ['daganbhuiyan', 'দাগনভূঞা'],
  Habiganj: ['nabiganj', 'nobiganj', 'madhabpur', 'chunarughat', 'bahubal', 'নবীগঞ্জ', 'মাধবপুর', 'চুনারুঘাট', 'বাহুবল'],
  Moulvibazar: ['sreemangal', 'srimangal', 'kulaura', 'kamalganj', 'শ্রীমঙ্গল', 'কুলাউড়া', 'কমলগঞ্জ'],
  Sunamganj: ['chhatak', 'chatak', 'derai', 'jagannathpur', 'ছাতক', 'দিরাই', 'জগন্নাথপুর'],
  Kishoreganj: ['bhairab', 'ভৈরব'],
  Jashore: ['benapole', 'jhikargacha', 'বেনাপোল', 'ঝিকরগাছা'],
  Kushtia: ['bheramara', 'ভেড়ামারা'],
  Tangail: ['madhupur', 'মধুপুর'],
  Rajshahi: ['godagari', 'boalia', 'গোদাগাড়ী'],
  Khulna: ['sonadanga', 'khalishpur', 'সোনাডাঙ্গা', 'খালিশপুর'],
};

// A division's capital is often written for the whole division ("Nabiganj, Sylhet" is in Habiganj):
// then a known upazila of another district in that division names the real district.
const DIVISIONS: Record<string, string[]> = {
  Dhaka: ['Gazipur', 'Narayanganj', 'Narsingdi', 'Manikganj', 'Munshiganj', 'Kishoreganj', 'Tangail', 'Faridpur', 'Gopalganj', 'Madaripur', 'Rajbari', 'Shariatpur'],
  Chattogram: ["Cox's Bazar", 'Cumilla', 'Brahmanbaria', 'Chandpur', 'Feni', 'Noakhali', 'Lakshmipur', 'Bandarban', 'Khagrachari', 'Rangamati'],
  Sylhet: ['Habiganj', 'Moulvibazar', 'Sunamganj'],
  Mymensingh: ['Netrokona', 'Jamalpur', 'Sherpur'],
  Rajshahi: ['Bogura', 'Chapai Nawabganj', 'Joypurhat', 'Naogaon', 'Natore', 'Pabna', 'Sirajganj'],
  Khulna: ['Bagerhat', 'Chuadanga', 'Jashore', 'Jhenaidah', 'Kushtia', 'Magura', 'Meherpur', 'Narail', 'Satkhira'],
};

// Text after a place name that makes it a road or a bus, not where the customer lives.
const ROAD_WORDS = new Set(['road', 'rd', 'highway', 'sarak', 'sharak', 'রোড', 'সড়ক', 'হাইওয়ে', 'counter', 'কাউন্টার']);
// A foreign address must not match a Dhaka area of the same name (Gulshan-e-Iqbal, Karachi).
const FOREIGN = new Set(['karachi', 'lahore', 'pakistan', 'india', 'kolkata', 'calcutta', 'delhi', 'mumbai', 'dubai', 'uae', 'saudi', 'riyadh', 'jeddah', 'qatar', 'doha', 'oman', 'kuwait', 'malaysia', 'singapore', 'london', 'usa', 'canada']);
// English words one letter away from a district name ("nature" / Natore): never a typo match.
const COMMON_WORDS = new Set(['nature', 'natural', 'mature', 'shelter', 'sylvia', 'manager', 'magical', 'fenix']);
// Bangla case endings a district name can carry ("ঢাকার", "সিলেটে", "চট্টগ্রামের").
const BN_SUFFIXES = ['', 'র', 'এর', 'ের', 'য়', 'য়', 'ে', 'তে', 'এ', 'স্থ'].map((x) => x.normalize('NFC'));

const BN_RE = /[ঀ-৿]/;

const normalize = (s: string): string =>
  s
    .normalize('NFC')
    .toLowerCase()
    .replace(/['’`]/g, '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '') // Latin accents only; Bangla marks are outside this range
    .normalize('NFC');

const tokenize = (s: string): string[] => {
  const raw = normalize(s).match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
  // "-gonj" is the usual spoken spelling of "-ganj"
  return raw.map((t) => (BN_RE.test(t) ? t : t.replace(/gonj$/, 'ganj').replace(/gong$/, 'ganj')));
};

// Optimal string alignment distance (a swap of two letters counts as one typo).
const typoDistance = (a: string, b: string, max: number): number => {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    let rowMin = Infinity;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      rowMin = Math.min(rowMin, d[i][j]);
    }
    if (rowMin > max) return max + 1;
  }
  return d[a.length][b.length];
};

// typos: how many letter mistakes a one-word name may have (0 = exact only)
type Pattern = { words: string[]; district: string; typos: number };

const buildPatterns = (): { names: Pattern[]; areas: Pattern[] } => {
  const names: Pattern[] = [];
  for (const d of BD_DISTRICTS) {
    const latin = [d.en, ...(d.aliases ?? [])];
    const bangla = [d.bn, ...(d.bnAliases ?? [])];
    for (const a of latin) {
      const words = tokenize(a);
      const w = words.length === 1 ? words[0].length : 0;
      names.push({ words, district: d.en, typos: w >= 9 ? 2 : w >= 6 ? 1 : 0 });
      // "Cox's Bazar" also written as one word
      if (words.length > 1) names.push({ words: [words.join('')], district: d.en, typos: 0 });
    }
    for (const a of bangla) names.push({ words: tokenize(a), district: d.en, typos: 0 });
  }
  const areas: Pattern[] = [];
  for (const [district, list] of Object.entries(AREAS)) {
    for (const a of list) {
      const words = tokenize(a);
      // area typos ("south bansree") only for long single words, so short names never collide
      areas.push({ words, district, typos: words.length === 1 && !BN_RE.test(a) && words[0].length >= 8 ? 1 : 0 });
      if (words.length > 1 && !BN_RE.test(a)) areas.push({ words: [words.join('')], district, typos: 0 });
    }
  }
  return { names, areas };
};

const PATTERNS = buildPatterns();

const wordMatches = (token: string, word: string, typos: number, last: boolean): boolean => {
  if (token === word) return true;
  if (BN_RE.test(word)) {
    // Bangla case endings only on the last word ("ঢাকার"), never a longer place ("ভোলাহাট")
    return last && token.startsWith(word) && BN_SUFFIXES.includes(token.slice(word.length));
  }
  if (!typos || token[0] !== word[0] || token.length < 5 || COMMON_WORDS.has(token)) return false;
  return typoDistance(token, word, typos) <= typos;
};

type Hit = { district: string; at: number; exact: boolean };

const findHits = (tokens: string[], patterns: Pattern[]): Hit[] => {
  const hits: Hit[] = [];
  for (let i = 0; i < tokens.length; i++) {
    for (const p of patterns) {
      const n = p.words.length;
      if (i + n > tokens.length) continue;
      let ok = true;
      let exact = true;
      for (let k = 0; k < n && ok; k++) {
        ok = wordMatches(tokens[i + k], p.words[k], p.typos, k === n - 1);
        if (ok && tokens[i + k] !== p.words[k]) exact = false;
      }
      if (!ok) continue;
      if (ROAD_WORDS.has(tokens[i + n] ?? '')) continue;
      hits.push({ district: p.district, at: i, exact });
    }
  }
  return hits;
};

/** The district this address is in, by the storefront's spelling ("Chattogram"), or null when unsure. */
export const detectDistrict = (address: string | null | undefined): string | null => {
  if (!address || !address.trim()) return null;
  const tokens = tokenize(address);
  if (!tokens.length || tokens.some((t) => FOREIGN.has(t))) return null;

  // 1. A district written out. Exact spellings beat typo matches; the last one written wins
  //    (addresses end with the district: "Gabtoli, Bogura").
  const named = findHits(tokens, PATTERNS.names);
  const pool = named.some((h) => h.exact) ? named.filter((h) => h.exact) : named;
  const areas = findHits(tokens, PATTERNS.areas);
  if (pool.length) {
    const last = pool.reduce((a, b) => (b.at >= a.at ? b : a)).district;
    const inDivision = DIVISIONS[last] ?? [];
    const sub = areas.filter((h) => inDivision.includes(h.district));
    // only when no other district of the division is written out
    if (sub.length && !pool.some((h) => inDivision.includes(h.district))) return sub[sub.length - 1].district;
    return last;
  }

  // 2. Otherwise a known area or upazila ("South Banasree", "Sonargaon").
  if (areas.length) return areas.reduce((a, b) => (b.at >= a.at ? b : a)).district;
  return null;
};

/** A district typed by hand, in the standard spelling ("chittagong" -> "Chattogram"); null if not a district. */
export const canonicalDistrict = (name: string | null | undefined): string | null => {
  if (!name || !name.trim()) return null;
  const tokens = tokenize(name);
  const hits = findHits(tokens, PATTERNS.names);
  return hits.length ? hits[0].district : null;
};
