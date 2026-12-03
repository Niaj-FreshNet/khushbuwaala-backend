// Bangla names for the fragrance taxonomy (taxonomy.ts), keyed by the same ids.
//
// `label` / `hint` are what the Bangla shop shows (filter chips, product card, product page).
// `aliases` are extra Bangla (and Bangla-script English) words customers type; search treats them
// like the English aliases. Nothing here is per product: one word list serves the whole catalogue.

export type BnEntry = { label: string; hint?: string; aliases?: string[] };
export type BnTable = Record<string, BnEntry>;

export const FAMILIES_BN: BnTable = {
  fresh: { label: 'সতেজ', hint: 'পরিষ্কার, হালকা, সদ্য গোসলের মতো', aliases: ['সতেজ', 'ফ্রেশ', 'তাজা'] },
  citrus: { label: 'সাইট্রাস', hint: 'লেবু, কমলা আর বার্গামটের ঝলমলে ঘ্রাণ', aliases: ['সাইট্রাস', 'লেবু', 'কমলা', 'মাল্টা'] },
  aquatic: { label: 'সামুদ্রিক', hint: 'সমুদ্রের হাওয়া আর জলের শীতলতা', aliases: ['সামুদ্রিক', 'সমুদ্র', 'অ্যাকুয়াটিক', 'একুয়াটিক'] },
  green: { label: 'সবুজ', hint: 'কাটা ঘাস, পাতা আর ভেষজের ঘ্রাণ', aliases: ['সবুজ', 'ঘাস', 'পাতা'] },
  aromatic: { label: 'অ্যারোমেটিক', hint: 'ল্যাভেন্ডার আর তাজা ভেষজ', aliases: ['অ্যারোমেটিক', 'এরোমেটিক', 'ভেষজ'] },
  floral: { label: 'ফুলেল', hint: 'গোলাপ, বেলি আর সাদা ফুলের ঘ্রাণ', aliases: ['ফুলেল', 'ফুল', 'ফুলের', 'ফ্লোরাল'] },
  fruity: { label: 'ফলের ঘ্রাণ', hint: 'আপেল, বেরি আর গ্রীষ্মের ফল', aliases: ['ফল', 'ফলের', 'ফ্রুটি'] },
  sweet: { label: 'মিষ্টি', hint: 'চিনি-মধুর মতো আরামদায়ক মিষ্টতা', aliases: ['মিষ্টি', 'মিস্টি', 'সুইট'] },
  gourmand: { label: 'গুরম্যান্ড', hint: 'ডেজার্টের মতো: ভ্যানিলা, চকলেট, ক্যারামেল', aliases: ['গুরম্যান্ড', 'গরম্যান্ড'] },
  powdery: { label: 'পাউডারি', hint: 'নরম, পাউডারের মতো কোমল', aliases: ['পাউডারি', 'পাউডার'] },
  musky: { label: 'মাস্কি', hint: 'নরম, উষ্ণ, ত্বকের মতো ঘ্রাণ', aliases: ['মাস্কি'] },
  amber: { label: 'অ্যাম্বার', hint: 'উষ্ণ, সোনালি, হালকা মিষ্টি', aliases: ['অ্যাম্বার', 'আম্বার', 'এম্বার'] },
  oriental: { label: 'ওরিয়েন্টাল', hint: 'আরবীয় ধাঁচ: রেজিন, লোবান আর মশলা', aliases: ['ওরিয়েন্টাল', 'অরিয়েন্টাল', 'আরবীয়', 'আরবি', 'এরাবিয়ান'] },
  spicy: { label: 'মশলাদার', hint: 'জাফরান, এলাচ আর গোলমরিচের উষ্ণতা', aliases: ['মশলাদার', 'মশলা', 'স্পাইসি'] },
  woody: { label: 'কাঠের ঘ্রাণ', hint: 'চন্দন, সিডার আর উদের গভীরতা', aliases: ['কাঠ', 'কাঠের', 'উডি'] },
  earthy: { label: 'মাটির ঘ্রাণ', hint: 'বৃষ্টিভেজা মাটি, প্যাচৌলি আর খস', aliases: ['মাটি', 'মাটির', 'আর্থি'] },
  smoky: { label: 'ধোঁয়াটে', hint: 'বাখুরের ধোঁয়া, তামাক আর লোবান', aliases: ['ধোঁয়া', 'ধোঁয়াটে', 'স্মোকি'] },
  leather: { label: 'লেদার', hint: 'সাহসী, গাঢ়, একটু বন্য', aliases: ['লেদার', 'চামড়া'] },
};

export const NOTES_BN: BnTable = {
  oud: { label: 'উদ', aliases: ['উদ', 'ঊদ', 'উধ', 'আউদ', 'অউদ', 'আগর', 'আগরউড', 'উদের'] },
  rose: { label: 'গোলাপ', aliases: ['গোলাপ', 'গোলাপের', 'রোজ', 'গুলাব'] },
  musk: { label: 'কস্তুরী', aliases: ['কস্তুরী', 'কস্তুরি', 'কস্তূরী', 'মাস্ক', 'মিশক', 'মেশক'] },
  amber: { label: 'অ্যাম্বার', aliases: ['অ্যাম্বার', 'আম্বার', 'এম্বার'] },
  vanilla: { label: 'ভ্যানিলা', aliases: ['ভ্যানিলা', 'ভেনিলা', 'ভানিলা'] },
  sandalwood: { label: 'চন্দন', aliases: ['চন্দন', 'চন্দনের', 'স্যান্ডেলউড', 'স্যান্ডাল'] },
  jasmine: { label: 'বেলি / জুঁই', aliases: ['বেলি', 'বেলী', 'জুঁই', 'জুই', 'জেসমিন', 'চামেলি'] },
  saffron: { label: 'জাফরান', aliases: ['জাফরান', 'স্যাফরন'] },
  patchouli: { label: 'প্যাচৌলি', aliases: ['প্যাচৌলি', 'পাচুলি', 'প্যাচুলি'] },
  bergamot: { label: 'বার্গামট', aliases: ['বার্গামট', 'বারগামট'] },
  citrus: { label: 'লেবু ও কমলা', aliases: ['লেবু', 'কমলা', 'মাল্টা', 'জাম্বুরা'] },
  lavender: { label: 'ল্যাভেন্ডার', aliases: ['ল্যাভেন্ডার', 'লেভেন্ডার'] },
  vetiver: { label: 'খস', aliases: ['খস', 'খাস', 'খসখস', 'ভেটিভার'] },
  cedar: { label: 'সিডার কাঠ', aliases: ['সিডার', 'সিডারউড'] },
  incense: { label: 'লোবান', aliases: ['লোবান', 'ধূপ', 'বাখুর', 'বখুর', 'বাখুরের'] },
  tobacco: { label: 'তামাক', aliases: ['তামাক', 'টোব্যাকো', 'টোবাকো'] },
  leather: { label: 'চামড়া', aliases: ['চামড়া', 'লেদার'] },
  cardamom: { label: 'এলাচ', aliases: ['এলাচ', 'এলাচি'] },
  cinnamon: { label: 'দারুচিনি', aliases: ['দারুচিনি'] },
  tonka: { label: 'টোঙ্কা বিন', aliases: ['টোঙ্কা', 'টনকা'] },
  honey: { label: 'মধু', aliases: ['মধু'] },
  caramel: { label: 'ক্যারামেল', aliases: ['ক্যারামেল', 'কেরামেল'] },
  chocolate: { label: 'চকলেট', aliases: ['চকলেট', 'চকোলেট', 'কোকো'] },
  coconut: { label: 'নারকেল', aliases: ['নারকেল', 'নারিকেল'] },
  apple: { label: 'আপেল', aliases: ['আপেল'] },
  pineapple: { label: 'আনারস', aliases: ['আনারস'] },
  peach: { label: 'পিচ', aliases: ['পিচ'] },
  berries: { label: 'বেরি', aliases: ['বেরি', 'স্ট্রবেরি', 'ব্লুবেরি'] },
  mint: { label: 'পুদিনা', aliases: ['পুদিনা', 'মিন্ট'] },
  geranium: { label: 'জেরানিয়াম', aliases: ['জেরানিয়াম'] },
  iris: { label: 'আইরিস', aliases: ['আইরিস'] },
  oakmoss: { label: 'ওকমস', aliases: ['ওকমস'] },
  pepper: { label: 'গোলমরিচ', aliases: ['গোলমরিচ', 'মরিচ', 'পেপার'] },
  neroli: { label: 'নেরোলি', aliases: ['নেরোলি'] },
  lily: { label: 'লিলি', aliases: ['লিলি'] },
  lotus: { label: 'পদ্ম', aliases: ['পদ্ম', 'লোটাস'] },
  nutmeg: { label: 'জায়ফল', aliases: ['জায়ফল'] },
  ginger: { label: 'আদা', aliases: ['আদা'] },
};

export const OCCASIONS_BN: BnTable = {
  daily: { label: 'প্রতিদিন', aliases: ['প্রতিদিন', 'প্রতিদিনের', 'দৈনন্দিন'] }, // not রোজকার: রোজ is how people type "rose"
  office: { label: 'অফিস', aliases: ['অফিস', 'অফিসে', 'কাজে'] },
  party: { label: 'পার্টি', aliases: ['পার্টি', 'পার্টিতে'] },
  date: { label: 'ডেট নাইট', aliases: ['ডেট', 'রোমান্টিক'] },
  formal: { label: 'আনুষ্ঠানিক দাওয়াত', aliases: ['অনুষ্ঠান', 'অনুষ্ঠানে', 'দাওয়াত', 'আনুষ্ঠানিক'] },
  wedding: { label: 'বিয়ে', aliases: ['বিয়ে', 'বিয়েতে', 'বিবাহ'] },
  prayer: { label: 'নামাজ ও ইবাদত', aliases: ['নামাজ', 'নামাজে', 'নামাজের', 'ইবাদত', 'জুমা', 'জুম্মা'] },
  traditional: { label: 'ঈদ ও উৎসব', aliases: ['উৎসব', 'ঈদ', 'ঈদে', 'পার্বণ'] },
  gift: { label: 'উপহার', aliases: ['উপহার', 'গিফট', 'গিফটের'] },
};

export const TIMES_BN: BnTable = {
  day: { label: 'দিনে', aliases: ['দিন', 'দিনে', 'দিনের'] },
  night: { label: 'সন্ধ্যা ও রাতে', aliases: ['রাত', 'রাতে', 'রাতের', 'সন্ধ্যা', 'সন্ধ্যায়'] },
};

export const SEASONS_BN: BnTable = {
  summer: { label: 'গরমে', aliases: ['গরম', 'গরমে', 'গ্রীষ্ম', 'গ্রীষ্মে'] },
  winter: { label: 'শীতে', aliases: ['শীত', 'শীতে', 'শীতের'] },
  rainy: { label: 'বর্ষায়', aliases: ['বর্ষা', 'বর্ষায়', 'বৃষ্টি'] },
};

export const LONGEVITY_BN: BnTable = {
  light: { label: 'হালকা স্থায়িত্ব', hint: 'কয়েক ঘণ্টায় মিলিয়ে যায়' },
  moderate: { label: 'মাঝারি স্থায়িত্ব', hint: 'দিনের কিছুটা সময় থাকে' },
  long: { label: 'দীর্ঘস্থায়ী', hint: 'দিনের বেশির ভাগ সময় থাকে', aliases: ['দীর্ঘস্থায়ী', 'লংলাস্টিং'] },
  very_long: { label: 'অনেক দীর্ঘস্থায়ী', hint: 'পরদিন সকালেও টের পাওয়া যায়' },
};

export const PROJECTION_BN: BnTable = {
  close: { label: 'ত্বকের কাছে', hint: 'কাছের মানুষই শুধু টের পায়' },
  moderate: { label: 'মাঝারি ছড়ায়', hint: 'হাতের দূরত্বে টের পাওয়া যায়' },
  strong: { label: 'জোরালো', hint: 'পুরো ঘরে ছড়ায়, সবাই খেয়াল করে', aliases: ['জোরালো', 'কড়া', 'স্ট্রং'] },
};

export const GENDERS_BN: BnTable = {
  men: { label: 'ছেলেদের জন্য', aliases: ['ছেলেদের', 'পুরুষ', 'পুরুষদের', 'জেন্টস'] },
  women: { label: 'মেয়েদের জন্য', aliases: ['মেয়েদের', 'নারী', 'মহিলা', 'মহিলাদের', 'লেডিস'] },
};

/** Bangla label for a taxonomy id, or null when none is written. */
export const bnLabel = (table: BnTable, id: string | null | undefined): string | null => (id ? table[id]?.label ?? null : null);
