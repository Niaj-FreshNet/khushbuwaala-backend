// District from a free-text address: pure, no database.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BD_DISTRICTS, canonicalDistrict, detectDistrict } from '../src/utils/bdDistrict';

const cases: Array<[string, string | null]> = [
  // English, district at the end
  ['Sukhan Pukur, Sayed Ahmed College, Gabtoli, Bogura (Bottola bus stand)', 'Bogura'],
  ['25 Otish diponkor road, Sobujbag, Dhaka', 'Dhaka'],
  ['H-32/3, R-10, Garisson R/A Dhaka Cantonment , Dhaka', 'Dhaka'],
  ['House No 06, Minto Road, Ramna, Dhaka.', 'Dhaka'],
  ['Borobazar, Netrokona', 'Netrokona'],
  ['21/5, Road 1, Block H, Mirpur-2, Dhaka', 'Dhaka'],
  ['271/2A,South Kafrul,Dhaka-1206', 'Dhaka'],
  ['Doulatpur, Bishwanath, Sylhet', 'Sylhet'],
  ['7, OIKKOTHAN, West Pirmoholla, Sylhet Sadar, Sylhet.', 'Sylhet'],
  ['Saptana, Lalmonirhat', 'Lalmonirhat'],
  ['Gulshanmor, joypurhat sadar, joypurhat', 'Joypurhat'],
  ['Habiganj Nobiganj kudupur primary school', 'Habiganj'],
  ['Gazipur, Hariken, Degerchala', 'Gazipur'],
  ['Nowgonj dinajpur', 'Dinajpur'],
  ["Kolatoli, Cox's Bazar", "Cox's Bazar"],
  ['Hotel road, Coxs Bazar', "Cox's Bazar"],
  ['Laboni point, coxsbazar', "Cox's Bazar"],
  ['Chapai road, Rajshahi', 'Rajshahi'],
  // old spellings
  ['Agrabad, Chittagong', 'Chattogram'],
  ['Kandirpar, Comilla', 'Cumilla'],
  ['Satmatha, Bogra', 'Bogura'],
  ['Rail road, Jessore', 'Jashore'],
  ['Nathullabad, Barisal', 'Barishal'],
  ['College road area, ctg', 'Chattogram'],
  // typos
  ['Tawid tower, bhaluka, Mymensing', 'Mymensingh'],
  ['Village: Shorifpur, Ashuganj, Bramhanbaria', 'Brahmanbaria'],
  ['Hajigonj aliganj Chadpur', 'Chandpur'],
  ['Shibgonj, Narayangonj', 'Narayanganj'],
  ['Zindabazar, Syhlet', 'Sylhet'],
  ['Kishorgonj sadar', 'Kishoreganj'],
  ['Tangial town', 'Tangail'],
  // Bangla
  ['তেরোখাদিয়া পশ্চিমপাড়া, ইমাম প্রশিক্ষণ মসজিদের পাশে, রাজপাড়া, রাজশাহী।', 'Rajshahi'],
  ['চান্দাইকোনা, রায়গঞ্জ, সিরাজগঞ্জ।', 'Sirajganj'],
  ['গোডাউন মোড়, মোহনগঞ্জ উপজেলা সদর, জেলা -নেত্রকোনা।', 'Netrokona'],
  ['মুরাদপুর ক্যান্টনমেন্ট সিলেট', 'Sylhet'],
  ['নাইওর পুল সিলেট সদর', 'Sylhet'],
  ['চান্দিনা পৌরসদর, চান্দিনা, কুমিল্লা', 'Cumilla'],
  ['মোগলের হাট, রাঙ্গুয়া, চট্টগ্রাম ', 'Chattogram'],
  ['বাড়ি ১২, রোড ৫, ধানমন্ডি, ঢাকা-১২০৫', 'Dhaka'],
  ['ঢাকার মিরপুর ১০', 'Dhaka'],
  ['বগুড়া সদর', 'Bogura'], // ড় as one character
  ['বগুড়া সদর', 'Bogura'], // ড় typed as two characters
  ['ময়মনসিংহ, ত্রিশাল', 'Mymensingh'],
  ['কক্স বাজার, কলাতলী', "Cox's Bazar"],
  // the district is a road or bus name, not where they live
  ['সিলেট বিশ্বনাথ নামাকাদি মৎস্য আড়ত, সুনামগঞ্জ রোড', 'Sylhet'],
  ['Mymensingh Road, Banglamotor, Dhaka', 'Dhaka'],
  ['House 5, Chittagong road, Siddhirganj', 'Narayanganj'],
  // a division's capital written for the whole division
  ['Begompur, Nabiganj, Sylhet', 'Habiganj'],
  ['Tongi, Dhaka', 'Gazipur'],
  ['Sonargaon, Dhaka', 'Narayanganj'],
  ['Mirpur 10, Dhaka', 'Dhaka'],
  ['Ranaping, Gopalganj, Sylhet', 'Sylhet'],
  ['রুপসদী উত্তর বাজার, সেলিম সাহেবের মাদ্রাসা Bancarampur ', 'Brahmanbaria'],
  // area or upazila only
  ['South Banasree', 'Dhaka'],
  ['south bansree', 'Dhaka'],
  ['south banasrtee j blck ', 'Dhaka'],
  ['Rampura', 'Dhaka'],
  ['House-1/D, Lift-03, House name( Purpakash), Basundhara Residential Area', 'Dhaka'],
  ['13/L East Madartek, Basabo, Sabujhbagh', 'Dhaka'],
  ['Address: House 13, Road 1, Block F, Sector 2, Aftabnagar 4 tala', 'Dhaka'],
  ['কামরাঙ্গীরচর , সেকশন, নবীনগর ১০ নাম্বর গুলি', 'Dhaka'],
  ['গ্রাম- নামাখি, ইউনিয়ন- সাধিপুর, সোনারগাঁও', 'Narayanganj'],
  ['Madarjjapara, Nazir ahamed chowdhury road, east rampur, halishahor', 'Chattogram'],
  ['Tongi, station road', 'Gazipur'],
  ['Uttara sector 7', 'Dhaka'],
  ['Sreemangal tea garden', 'Moulvibazar'],
  ['Teknaf bazar', "Cox's Bazar"],
  // unsure: leave empty
  ['K block, House 366, Road 14', null],
  ['Gobindropur', null],
  ['2121 aaaa', null],
  ['House # B-31 Phase-II Gulshan E Hadeed Bin Qasim Karachi', null],
  ['', null],
  ['   ', null],
  // ordinary words that look like places
  ['Near nature park, Block C', null],
  ['Bhola road shop', null],
  ['ভোলাহাট বাজার', null],
];

test('detectDistrict: real addresses', () => {
  for (const [address, expected] of cases) {
    assert.equal(detectDistrict(address), expected, address);
  }
});

test('detectDistrict: every district by its English and Bangla name', () => {
  assert.equal(BD_DISTRICTS.length, 64);
  for (const d of BD_DISTRICTS) {
    assert.equal(detectDistrict(`Holding 4, ${d.en}`), d.en, d.en);
    assert.equal(detectDistrict(`বাসা ৪, ${d.bn}`), d.en, d.bn);
    assert.equal(detectDistrict(d.en.toUpperCase()), d.en, d.en.toUpperCase());
  }
});

test('detectDistrict: the last district written wins, exact before typo', () => {
  assert.equal(detectDistrict('Comilla para, Feni'), 'Feni');
  assert.equal(detectDistrict('Dhaka Bank, Zindabazar, Sylhet'), 'Sylhet');
  // "Sylhet" exact beats "Natore"-like typo words
  assert.equal(detectDistrict('Sylhet, nature view'), 'Sylhet');
});

test('detectDistrict: null and undefined', () => {
  assert.equal(detectDistrict(null), null);
  assert.equal(detectDistrict(undefined), null);
});

test('canonicalDistrict: hand-typed names in the standard spelling', () => {
  assert.equal(canonicalDistrict('chittagong'), 'Chattogram');
  assert.equal(canonicalDistrict('Comilla'), 'Cumilla');
  assert.equal(canonicalDistrict('ঢাকা'), 'Dhaka');
  assert.equal(canonicalDistrict("Cox's Bazar"), "Cox's Bazar");
  assert.equal(canonicalDistrict('Mirpur'), null);
  assert.equal(canonicalDistrict(''), null);
});
