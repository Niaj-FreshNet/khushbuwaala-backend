// GENERATED from _dev/scent-research/taxonomy.json by gen_vocab.py. Edit the taxonomy, then regenerate.
// One fixed list of scent words: every verified product uses only these keys.

export const FAMILIES = {
  "fresh": {
    "en": "Fresh",
    "bn": "ফ্রেশ / সতেজ"
  },
  "floral": {
    "en": "Floral",
    "bn": "ফ্লোরাল / ফুলেল"
  },
  "fruity": {
    "en": "Fruity",
    "bn": "ফ্রুটি / ফলের"
  },
  "sweet": {
    "en": "Sweet & Gourmand",
    "bn": "মিষ্টি / গুরম্যান্ড"
  },
  "amber": {
    "en": "Amber & Oriental",
    "bn": "অ্যাম্বার / ওরিয়েন্টাল"
  },
  "woody": {
    "en": "Woody",
    "bn": "উডি / কাঠের"
  },
  "oud": {
    "en": "Oud",
    "bn": "উদ / আগর"
  },
  "musk": {
    "en": "Musk",
    "bn": "মাস্ক / মেশক"
  }
} as const;

export const ACCORDS = {
  "citrus": {
    "en": "Citrus",
    "bn": "সাইট্রাস / লেবু",
    "family": "fresh",
    "search": [
      "lemon",
      "lime",
      "orange",
      "bergamot",
      "lebu",
      "লেবু",
      "কমলা"
    ]
  },
  "aquatic": {
    "en": "Aquatic",
    "bn": "অ্যাকুয়াটিক / সামুদ্রিক",
    "family": "fresh",
    "search": [
      "marine",
      "sea",
      "ocean",
      "water",
      "blue",
      "samudrik",
      "সমুদ্র"
    ]
  },
  "ozonic": {
    "en": "Ozonic",
    "bn": "ওজোনিক / বাতাসের মতো",
    "family": "fresh",
    "search": [
      "airy",
      "clean air"
    ]
  },
  "green": {
    "en": "Green",
    "bn": "গ্রিন / সবুজ পাতা",
    "family": "fresh",
    "search": [
      "leafy",
      "grass",
      "sobuj",
      "সবুজ"
    ]
  },
  "aromatic": {
    "en": "Aromatic",
    "bn": "অ্যারোম্যাটিক",
    "family": "fresh",
    "search": [
      "fougere",
      "barbershop"
    ]
  },
  "herbal": {
    "en": "Herbal",
    "bn": "হারবাল / ভেষজ",
    "family": "fresh",
    "search": [
      "basil",
      "sage",
      "mint",
      "pudina"
    ]
  },
  "lavender": {
    "en": "Lavender",
    "bn": "ল্যাভেন্ডার",
    "family": "fresh",
    "search": []
  },
  "fresh_spicy": {
    "en": "Fresh spicy",
    "bn": "ফ্রেশ মশলা",
    "family": "fresh",
    "search": [
      "pepper",
      "ginger",
      "cardamom",
      "golmorich",
      "এলাচ"
    ]
  },
  "warm_spicy": {
    "en": "Warm spicy",
    "bn": "উষ্ণ মশলা",
    "family": "amber",
    "search": [
      "cinnamon",
      "clove",
      "saffron",
      "daruchini",
      "jafran",
      "দারুচিনি",
      "জাফরান"
    ]
  },
  "floral": {
    "en": "Floral",
    "bn": "ফ্লোরাল / ফুলেল",
    "family": "floral",
    "search": [
      "flower",
      "ful",
      "ফুল"
    ]
  },
  "white_floral": {
    "en": "White floral",
    "bn": "সাদা ফুল (বেলি, রজনীগন্ধা)",
    "family": "floral",
    "search": [
      "beli",
      "rojonigondha",
      "tuberose",
      "gardenia",
      "বেলি",
      "রজনীগন্ধা"
    ]
  },
  "rose": {
    "en": "Rose",
    "bn": "গোলাপ",
    "family": "floral",
    "search": [
      "gulab",
      "golap",
      "taif",
      "গোলাপ"
    ]
  },
  "jasmine": {
    "en": "Jasmine",
    "bn": "জুঁই / বেলি",
    "family": "floral",
    "search": [
      "juhi",
      "beli",
      "jasmine",
      "জুঁই"
    ]
  },
  "yellow_floral": {
    "en": "Yellow floral",
    "bn": "হলুদ ফুল (চম্পা, ইলাং)",
    "family": "floral",
    "search": [
      "champa",
      "ylang",
      "frangipani",
      "kathgolap",
      "কাঠগোলাপ",
      "চম্পা"
    ]
  },
  "iris": {
    "en": "Iris",
    "bn": "আইরিস",
    "family": "floral",
    "search": [
      "orris"
    ]
  },
  "powdery": {
    "en": "Powdery",
    "bn": "পাউডারি",
    "family": "floral",
    "search": [
      "powder",
      "baby powder",
      "soft"
    ]
  },
  "fruity": {
    "en": "Fruity",
    "bn": "ফ্রুটি / ফলের",
    "family": "fruity",
    "search": [
      "apple",
      "berry",
      "peach",
      "pear",
      "phol",
      "আপেল",
      "ফল"
    ]
  },
  "tropical": {
    "en": "Tropical",
    "bn": "ট্রপিক্যাল",
    "family": "fruity",
    "search": [
      "pineapple",
      "mango",
      "coconut",
      "anaros",
      "আনারস"
    ]
  },
  "sweet": {
    "en": "Sweet",
    "bn": "মিষ্টি",
    "family": "sweet",
    "search": [
      "sugar",
      "candy",
      "misti",
      "মিষ্টি"
    ]
  },
  "vanilla": {
    "en": "Vanilla",
    "bn": "ভ্যানিলা",
    "family": "sweet",
    "search": []
  },
  "caramel": {
    "en": "Caramel",
    "bn": "ক্যারামেল",
    "family": "sweet",
    "search": [
      "toffee",
      "praline"
    ]
  },
  "chocolate": {
    "en": "Chocolate & coffee",
    "bn": "চকলেট / কফি",
    "family": "sweet",
    "search": [
      "cocoa",
      "coffee",
      "cacao",
      "চকলেট",
      "কফি"
    ]
  },
  "honey": {
    "en": "Honey",
    "bn": "মধু",
    "family": "sweet",
    "search": [
      "modhu",
      "মধু"
    ]
  },
  "lactonic": {
    "en": "Milky / creamy",
    "bn": "দুধের মতো / ক্রিমি",
    "family": "sweet",
    "search": [
      "milk",
      "cream",
      "creamy"
    ]
  },
  "coconut": {
    "en": "Coconut",
    "bn": "নারকেল",
    "family": "sweet",
    "search": [
      "narikel",
      "নারকেল"
    ]
  },
  "amber": {
    "en": "Amber",
    "bn": "অ্যাম্বার",
    "family": "amber",
    "search": [
      "ambar",
      "ambergris",
      "warm"
    ]
  },
  "balsamic": {
    "en": "Balsamic",
    "bn": "বালসামিক",
    "family": "amber",
    "search": [
      "benzoin",
      "labdanum"
    ]
  },
  "resinous": {
    "en": "Resinous",
    "bn": "রেজিনের মতো",
    "family": "amber",
    "search": [
      "resin",
      "myrrh",
      "frankincense"
    ]
  },
  "incense": {
    "en": "Incense / bakhoor",
    "bn": "ধূপ / বাখুর",
    "family": "amber",
    "search": [
      "bakhoor",
      "bukhoor",
      "dhup",
      "loban",
      "ধূপ",
      "লোবান",
      "বাখুর"
    ]
  },
  "woody": {
    "en": "Woody",
    "bn": "উডি / কাঠের",
    "family": "woody",
    "search": [
      "wood",
      "cedar",
      "kath",
      "কাঠ"
    ]
  },
  "sandalwood": {
    "en": "Sandalwood",
    "bn": "চন্দন",
    "family": "woody",
    "search": [
      "chandan",
      "chondon",
      "চন্দন"
    ]
  },
  "vetiver": {
    "en": "Vetiver / khus",
    "bn": "খস / ভেটিভার",
    "family": "woody",
    "search": [
      "khus",
      "khas",
      "ruh khus",
      "খস"
    ]
  },
  "patchouli": {
    "en": "Patchouli",
    "bn": "প্যাচৌলি",
    "family": "woody",
    "search": []
  },
  "earthy": {
    "en": "Earthy",
    "bn": "মাটির ঘ্রাণ",
    "family": "woody",
    "search": [
      "mitti",
      "soil",
      "rain",
      "মাটি"
    ]
  },
  "mossy": {
    "en": "Mossy",
    "bn": "মসি",
    "family": "woody",
    "search": [
      "oakmoss",
      "chypre"
    ]
  },
  "oud": {
    "en": "Oud",
    "bn": "উদ / আগর",
    "family": "oud",
    "search": [
      "oudh",
      "agarwood",
      "agar",
      "aud",
      "উদ",
      "আগর"
    ]
  },
  "smoky": {
    "en": "Smoky",
    "bn": "ধোঁয়াটে",
    "family": "oud",
    "search": [
      "smoke"
    ]
  },
  "leather": {
    "en": "Leather",
    "bn": "লেদার / চামড়া",
    "family": "oud",
    "search": [
      "suede",
      "chamra"
    ]
  },
  "animalic": {
    "en": "Animalic",
    "bn": "অ্যানিমালিক",
    "family": "oud",
    "search": [
      "deer musk",
      "kasturi",
      "civet",
      "কস্তুরি"
    ]
  },
  "tobacco": {
    "en": "Tobacco",
    "bn": "তামাক",
    "family": "amber",
    "search": [
      "tamak",
      "তামাক"
    ]
  },
  "musky": {
    "en": "Musky",
    "bn": "মাস্কি / মেশক",
    "family": "musk",
    "search": [
      "musk",
      "misk",
      "mesk",
      "মেশক",
      "মাস্ক"
    ]
  },
  "white_musk": {
    "en": "Clean white musk",
    "bn": "সাদা মাস্ক (ক্লিন)",
    "family": "musk",
    "search": [
      "tahara",
      "clean",
      "soapy",
      "white musk",
      "তাহারা"
    ]
  },
  "soapy": {
    "en": "Soapy / clean",
    "bn": "সাবানের মতো পরিষ্কার",
    "family": "musk",
    "search": [
      "clean",
      "fresh laundry",
      "aldehyde"
    ]
  },
  "metallic": {
    "en": "Metallic",
    "bn": "মেটালিক",
    "family": "fresh",
    "search": []
  }
} as const;

export const OCCASIONS = {
  "everyday": {
    "en": "Everyday",
    "bn": "প্রতিদিন"
  },
  "office": {
    "en": "Office & work",
    "bn": "অফিস"
  },
  "evening": {
    "en": "Evening out",
    "bn": "সন্ধ্যা / বাইরে"
  },
  "party": {
    "en": "Party & wedding",
    "bn": "পার্টি / বিয়ে"
  },
  "date": {
    "en": "Date & romance",
    "bn": "ডেট / রোমান্টিক"
  },
  "formal": {
    "en": "Formal",
    "bn": "ফর্মাল"
  },
  "prayer": {
    "en": "Prayer & Jummah",
    "bn": "নামাজ / জুম্মা"
  },
  "gift": {
    "en": "Gift",
    "bn": "উপহার"
  }
} as const;

export const SEASONS = {
  "summer": "গরম",
  "monsoon": "বর্ষা",
  "winter": "শীত",
  "all": "সারা বছর"
} as const;

export const TIMES = {
  "day": "দিনে",
  "night": "রাতে",
  "both": "দিন-রাত"
} as const;

export const SCALES = {
  "sweetness": [
    "Not sweet",
    "Slightly sweet",
    "Sweet",
    "Very sweet",
    "Dessert-sweet"
  ],
  "freshness": [
    "Warm/heavy",
    "Mostly warm",
    "Balanced",
    "Fresh",
    "Very fresh"
  ],
  "intensity": [
    "Very soft (skin scent)",
    "Soft",
    "Medium",
    "Strong",
    "Very strong"
  ]
} as const;

export type FamilyKey = keyof typeof FAMILIES;
export type AccordKey = keyof typeof ACCORDS;
export type OccasionKey = keyof typeof OCCASIONS;
export type SeasonKey = keyof typeof SEASONS;
export type TimeKey = keyof typeof TIMES;
