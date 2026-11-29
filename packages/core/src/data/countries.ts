import { getLocale, msg, type Locale } from '../i18n';

/**
 * The countries the guessing game can draw. Coordinates are rough geographic
 * centres (to about a degree), which is all a "how far, which way" clue needs.
 * Kept to well-known sovereign states so a guess is a matter of geography, not
 * of knowing a list.
 */
export type Continent = 'Africa' | 'Asia' | 'Europe' | 'North America' | 'South America' | 'Oceania';

/** Every continent, marked for translation here once; a country's is shown with `t(country.continent)`. */
export const CONTINENTS: readonly Continent[] = [msg('Africa'), msg('Asia'), msg('Europe'), msg('North America'), msg('South America'), msg('Oceania')];

export interface Country {
  /** ISO 3166-1 alpha-2, upper case. */
  readonly code: string;
  readonly name: string;
  readonly capital: string;
  readonly continent: Continent;
  readonly lat: number;
  readonly lon: number;
  /** Other names a player might type. */
  readonly aliases?: readonly string[];
}

const c = (
  code: string,
  name: string,
  capital: string,
  continent: Continent,
  lat: number,
  lon: number,
  aliases?: readonly string[],
): Country => (aliases ? { code, name, capital, continent, lat, lon, aliases } : { code, name, capital, continent, lat, lon });

/**
 * Entries left out of the game in a given language. In Simplified Chinese the
 * list is read by people in mainland China, where an app that presents Taiwan
 * as a country to guess is removed from the App Store.
 */
const LEFT_OUT: Partial<Record<Locale, readonly string[]>> = { 'zh-Hans': ['TW'] };

const ALL_COUNTRIES: readonly Country[] = [
  // Africa
  c('DZ', msg('Algeria'), msg('Algiers'), 'Africa', 28, 3),
  c('AO', msg('Angola'), msg('Luanda'), 'Africa', -12.5, 18.5),
  c('BW', msg('Botswana'), msg('Gaborone'), 'Africa', -22, 24),
  c('CM', msg('Cameroon'), msg('Yaoundé'), 'Africa', 5.5, 12.5),
  c('TD', msg('Chad'), msg("N'Djamena"), 'Africa', 15.5, 19),
  c('CD', msg('Democratic Republic of the Congo'), msg('Kinshasa'), 'Africa', -3, 23.5, ['DR Congo', 'DRC', 'Congo']),
  c('EG', msg('Egypt'), msg('Cairo'), 'Africa', 26.5, 30),
  c('ET', msg('Ethiopia'), msg('Addis Ababa'), 'Africa', 9, 39.5),
  c('GH', msg('Ghana'), msg('Accra'), 'Africa', 8, -1.5),
  c('CI', msg('Ivory Coast'), msg('Yamoussoukro'), 'Africa', 7.5, -5.5, ["Côte d'Ivoire", 'Cote dIvoire']),
  c('KE', msg('Kenya'), msg('Nairobi'), 'Africa', 0.5, 38),
  c('LY', msg('Libya'), msg('Tripoli'), 'Africa', 27, 17.5),
  c('MG', msg('Madagascar'), msg('Antananarivo'), 'Africa', -19.5, 46.5),
  c('ML', msg('Mali'), msg('Bamako'), 'Africa', 17.5, -2),
  c('MA', msg('Morocco'), msg('Rabat'), 'Africa', 32, -6),
  c('MZ', msg('Mozambique'), msg('Maputo'), 'Africa', -18.5, 35.5),
  c('NA', msg('Namibia'), msg('Windhoek'), 'Africa', -22, 17),
  c('NE', msg('Niger'), msg('Niamey'), 'Africa', 17.5, 9),
  c('NG', msg('Nigeria'), msg('Abuja'), 'Africa', 9.5, 8),
  c('SN', msg('Senegal'), msg('Dakar'), 'Africa', 14.5, -14.5),
  c('SO', msg('Somalia'), msg('Mogadishu'), 'Africa', 5.5, 46),
  c('ZA', msg('South Africa'), msg('Pretoria'), 'Africa', -29, 25),
  c('SD', msg('Sudan'), msg('Khartoum'), 'Africa', 15.5, 30),
  c('TZ', msg('Tanzania'), msg('Dodoma'), 'Africa', -6.5, 35),
  c('TN', msg('Tunisia'), msg('Tunis'), 'Africa', 34, 9.5),
  c('UG', msg('Uganda'), msg('Kampala'), 'Africa', 1.5, 32.5),
  c('ZM', msg('Zambia'), msg('Lusaka'), 'Africa', -13.5, 28),
  c('ZW', msg('Zimbabwe'), msg('Harare'), 'Africa', -19.5, 30),
  // Asia
  c('AF', msg('Afghanistan'), msg('Kabul'), 'Asia', 33.5, 66),
  c('AM', msg('Armenia'), msg('Yerevan'), 'Asia', 40.3, 45),
  c('AZ', msg('Azerbaijan'), msg('Baku'), 'Asia', 40.3, 47.5),
  c('BD', msg('Bangladesh'), msg('Dhaka'), 'Asia', 23.5, 90),
  c('BT', msg('Bhutan'), msg('Thimphu'), 'Asia', 27.5, 90.5),
  c('KH', msg('Cambodia'), msg('Phnom Penh'), 'Asia', 12.5, 105),
  c('CN', msg('China'), msg('Beijing'), 'Asia', 35, 103),
  c('GE', msg('Georgia'), msg('Tbilisi'), 'Asia', 42, 43.5),
  c('IN', msg('India'), msg('New Delhi'), 'Asia', 22, 79),
  c('ID', msg('Indonesia'), msg('Jakarta'), 'Asia', -2.5, 118),
  c('IR', msg('Iran'), msg('Tehran'), 'Asia', 32.5, 54),
  c('IQ', msg('Iraq'), msg('Baghdad'), 'Asia', 33, 43.5),
  c('IL', msg('Israel'), msg('Jerusalem'), 'Asia', 31.5, 35),
  c('JP', msg('Japan'), msg('Tokyo'), 'Asia', 36.5, 138),
  c('JO', msg('Jordan'), msg('Amman'), 'Asia', 31, 36.5),
  c('KZ', msg('Kazakhstan'), msg('Astana'), 'Asia', 48, 67),
  c('KG', msg('Kyrgyzstan'), msg('Bishkek'), 'Asia', 41.5, 74.5),
  c('LA', msg('Laos'), msg('Vientiane'), 'Asia', 18, 104),
  c('LB', msg('Lebanon'), msg('Beirut'), 'Asia', 33.9, 35.9),
  c('MY', msg('Malaysia'), msg('Kuala Lumpur'), 'Asia', 4, 109),
  c('MN', msg('Mongolia'), msg('Ulaanbaatar'), 'Asia', 46.5, 104),
  c('MM', msg('Myanmar'), msg('Naypyidaw'), 'Asia', 19.5, 96.5, ['Burma']),
  c('NP', msg('Nepal'), msg('Kathmandu'), 'Asia', 28.5, 84),
  c('KP', msg('North Korea'), msg('Pyongyang'), 'Asia', 40, 127),
  c('OM', msg('Oman'), msg('Muscat'), 'Asia', 21, 57),
  c('PK', msg('Pakistan'), msg('Islamabad'), 'Asia', 30, 69.5),
  c('PH', msg('Philippines'), msg('Manila'), 'Asia', 12.5, 122.5),
  c('QA', msg('Qatar'), msg('Doha'), 'Asia', 25.3, 51.2),
  c('SA', msg('Saudi Arabia'), msg('Riyadh'), 'Asia', 24, 45),
  c('SG', msg('Singapore'), msg('Singapore'), 'Asia', 1.35, 103.8),
  c('KR', msg('South Korea'), msg('Seoul'), 'Asia', 36.5, 127.8, ['Korea']),
  c('LK', msg('Sri Lanka'), msg('Sri Jayawardenepura Kotte'), 'Asia', 7.5, 80.7),
  c('SY', msg('Syria'), msg('Damascus'), 'Asia', 35, 38.5),
  c('TW', msg('Taiwan'), msg('Taipei'), 'Asia', 23.7, 121),
  c('TH', msg('Thailand'), msg('Bangkok'), 'Asia', 15.5, 101),
  c('TR', msg('Turkey'), msg('Ankara'), 'Asia', 39, 35.5, ['Türkiye', 'Turkiye']),
  c('AE', msg('United Arab Emirates'), msg('Abu Dhabi'), 'Asia', 24, 54, ['UAE', 'Emirates']),
  c('UZ', msg('Uzbekistan'), msg('Tashkent'), 'Asia', 41.5, 64),
  c('VN', msg('Vietnam'), msg('Hanoi'), 'Asia', 16.5, 107, ['Viet Nam']),
  c('YE', msg('Yemen'), msg("Sana'a"), 'Asia', 15.5, 48),
  // Europe
  c('AL', msg('Albania'), msg('Tirana'), 'Europe', 41, 20),
  c('AT', msg('Austria'), msg('Vienna'), 'Europe', 47.5, 14.5),
  c('BY', msg('Belarus'), msg('Minsk'), 'Europe', 53.5, 28),
  c('BE', msg('Belgium'), msg('Brussels'), 'Europe', 50.7, 4.6),
  c('BA', msg('Bosnia and Herzegovina'), msg('Sarajevo'), 'Europe', 44, 18, ['Bosnia']),
  c('BG', msg('Bulgaria'), msg('Sofia'), 'Europe', 42.7, 25.5),
  c('HR', msg('Croatia'), msg('Zagreb'), 'Europe', 45.2, 16),
  c('CY', msg('Cyprus'), msg('Nicosia'), 'Europe', 35, 33),
  c('CZ', msg('Czech Republic'), msg('Prague'), 'Europe', 49.8, 15.5, ['Czechia']),
  c('DK', msg('Denmark'), msg('Copenhagen'), 'Europe', 56, 10),
  c('EE', msg('Estonia'), msg('Tallinn'), 'Europe', 58.7, 25),
  c('FI', msg('Finland'), msg('Helsinki'), 'Europe', 64, 26),
  c('FR', msg('France'), msg('Paris'), 'Europe', 46.5, 2.5),
  c('DE', msg('Germany'), msg('Berlin'), 'Europe', 51, 10.5),
  c('GR', msg('Greece'), msg('Athens'), 'Europe', 39, 22),
  c('HU', msg('Hungary'), msg('Budapest'), 'Europe', 47.2, 19.5),
  c('IS', msg('Iceland'), msg('Reykjavík'), 'Europe', 65, -18.5),
  c('IE', msg('Ireland'), msg('Dublin'), 'Europe', 53.2, -8),
  c('IT', msg('Italy'), msg('Rome'), 'Europe', 42.5, 12.5),
  c('LV', msg('Latvia'), msg('Riga'), 'Europe', 57, 25),
  c('LT', msg('Lithuania'), msg('Vilnius'), 'Europe', 55.3, 24),
  c('LU', msg('Luxembourg'), msg('Luxembourg'), 'Europe', 49.8, 6.1),
  c('MT', msg('Malta'), msg('Valletta'), 'Europe', 35.9, 14.4),
  c('MD', msg('Moldova'), msg('Chișinău'), 'Europe', 47.2, 28.5),
  c('ME', msg('Montenegro'), msg('Podgorica'), 'Europe', 42.7, 19.3),
  c('NL', msg('Netherlands'), msg('Amsterdam'), 'Europe', 52.3, 5.5, ['Holland', 'The Netherlands']),
  c('MK', msg('North Macedonia'), msg('Skopje'), 'Europe', 41.6, 21.7, ['Macedonia']),
  c('NO', msg('Norway'), msg('Oslo'), 'Europe', 62, 10),
  c('PL', msg('Poland'), msg('Warsaw'), 'Europe', 52, 19.5),
  c('PT', msg('Portugal'), msg('Lisbon'), 'Europe', 39.5, -8),
  c('RO', msg('Romania'), msg('Bucharest'), 'Europe', 46, 25),
  c('RU', msg('Russia'), msg('Moscow'), 'Europe', 60, 90),
  c('RS', msg('Serbia'), msg('Belgrade'), 'Europe', 44, 21),
  c('SK', msg('Slovakia'), msg('Bratislava'), 'Europe', 48.7, 19.5),
  c('SI', msg('Slovenia'), msg('Ljubljana'), 'Europe', 46.1, 14.8),
  c('ES', msg('Spain'), msg('Madrid'), 'Europe', 40, -3.7),
  c('SE', msg('Sweden'), msg('Stockholm'), 'Europe', 62, 15),
  c('CH', msg('Switzerland'), msg('Bern'), 'Europe', 46.8, 8.2),
  c('UA', msg('Ukraine'), msg('Kyiv'), 'Europe', 49, 32),
  c('GB', msg('United Kingdom'), msg('London'), 'Europe', 54, -2.5, ['UK', 'Britain', 'Great Britain', 'England']),
  // North America
  c('BS', msg('Bahamas'), msg('Nassau'), 'North America', 24.5, -77.5, ['The Bahamas']),
  c('BZ', msg('Belize'), msg('Belmopan'), 'North America', 17.2, -88.7),
  c('CA', msg('Canada'), msg('Ottawa'), 'North America', 60, -96),
  c('CR', msg('Costa Rica'), msg('San José'), 'North America', 10, -84),
  c('CU', msg('Cuba'), msg('Havana'), 'North America', 21.5, -79.5),
  c('DO', msg('Dominican Republic'), msg('Santo Domingo'), 'North America', 19, -70.5),
  c('SV', msg('El Salvador'), msg('San Salvador'), 'North America', 13.8, -88.9),
  c('GT', msg('Guatemala'), msg('Guatemala City'), 'North America', 15.5, -90.3),
  c('HT', msg('Haiti'), msg('Port-au-Prince'), 'North America', 19, -72.5),
  c('HN', msg('Honduras'), msg('Tegucigalpa'), 'North America', 15, -86.5),
  c('JM', msg('Jamaica'), msg('Kingston'), 'North America', 18.1, -77.3),
  c('MX', msg('Mexico'), msg('Mexico City'), 'North America', 23.5, -102.5),
  c('NI', msg('Nicaragua'), msg('Managua'), 'North America', 13, -85),
  c('PA', msg('Panama'), msg('Panama City'), 'North America', 8.5, -80),
  c('US', msg('United States'), msg('Washington, D.C.'), 'North America', 39.5, -98.5, ['USA', 'America', 'United States of America', 'US']),
  // South America
  c('AR', msg('Argentina'), msg('Buenos Aires'), 'South America', -35, -65),
  c('BO', msg('Bolivia'), msg('Sucre'), 'South America', -17, -64.5),
  c('BR', msg('Brazil'), msg('Brasília'), 'South America', -10, -53),
  c('CL', msg('Chile'), msg('Santiago'), 'South America', -33, -71),
  c('CO', msg('Colombia'), msg('Bogotá'), 'South America', 4, -73),
  c('EC', msg('Ecuador'), msg('Quito'), 'South America', -1.5, -78.5),
  c('GY', msg('Guyana'), msg('Georgetown'), 'South America', 5, -59),
  c('PY', msg('Paraguay'), msg('Asunción'), 'South America', -23.5, -58.5),
  c('PE', msg('Peru'), msg('Lima'), 'South America', -10, -76),
  c('SR', msg('Suriname'), msg('Paramaribo'), 'South America', 4, -56),
  c('UY', msg('Uruguay'), msg('Montevideo'), 'South America', -33, -56),
  c('VE', msg('Venezuela'), msg('Caracas'), 'South America', 7, -66),
  // Oceania
  c('AU', msg('Australia'), msg('Canberra'), 'Oceania', -25, 134),
  c('FJ', msg('Fiji'), msg('Suva'), 'Oceania', -17.8, 178),
  c('NZ', msg('New Zealand'), msg('Wellington'), 'Oceania', -41, 173),
  c('PG', msg('Papua New Guinea'), msg('Port Moresby'), 'Oceania', -6.5, 147),
  c('WS', msg('Samoa'), msg('Apia'), 'Oceania', -13.8, -172.1),
  c('SB', msg('Solomon Islands'), msg('Honiara'), 'Oceania', -9.5, 160),
  c('TO', msg('Tonga'), msg("Nuku'alofa"), 'Oceania', -21.2, -175.2),
  c('VU', msg('Vanuatu'), msg('Port Vila'), 'Oceania', -16, 167),
];

export const COUNTRIES: readonly Country[] = ALL_COUNTRIES.filter((country) => !(LEFT_OUT[getLocale()] ?? []).includes(country.code));
