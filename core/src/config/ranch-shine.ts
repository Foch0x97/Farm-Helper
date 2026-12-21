import { animalMap } from './ranch-animals';

// The four confirmed breeding candidates remain usable with older resource packs.
const candidates = [
    { animalId: 60002, cubId: 67002, level: 3 },
    { animalId: 60003, cubId: 67003, level: 9 },
    { animalId: 60004, cubId: 67004, level: 11 },
    { animalId: 60005, cubId: 67005, level: 14 },
];

export const shineCandidates = candidates.flatMap(candidate => {
    const config = animalMap.get(candidate.animalId);
    return config ? [{ ...candidate, config }] : [];
});
export const shineCubs = new Map(shineCandidates.map(({ cubId, config }) => [
    cubId, { ...config, giantCubItemId: 0, shineCubItemId: cubId },
]));
export const SHINE_GIFT_ITEM_ID = 300001;
export const SHINE_REQUIRED_LEVEL = 26;
