// "A day with Amina": a mother in Kaduna shows everyday care in N-Health. Narration: vo.json / audio/vo.wav.
import { story, person, bed, blanket, moto, bloodBag, thermometer, heatWaves, hearts, coins, SKIN } from './lib/storybook.js';

const vo = await fetch('vo.json').then((r) => r.json());

const amina = (o) => ({ s: 500, skin: SKIN.amina, top: '#2E7F7A', sleeve: '#2E7F7A', bottom: '#245F5B', trim: '#C9A24B', robe: true, female: true, head: 'hijab', headCol: '#3A9C93', seed: 5, ...o });
const fatima = (o) => ({ s: 300, skin: SKIN.fatima, top: '#E99AB4', sleeve: '#E99AB4', bottom: '#E99AB4', trim: '#F6D7E2', robe: true, kid: true, female: true, head: 'hijab', headCol: '#F2A7C0', seed: 6, ...o });
const nurse = (o) => ({ s: 500, skin: SKIN.nurse, top: '#5DA9D6', sleeve: '#5DA9D6', bottom: '#3B86B8', plain: true, head: 'nurse-hijab', headCol: '#2F6E99', seed: 7, badge: '#fff', ...o });
const rider = { skin: SKIN.rider, top: '#E9B949', sleeve: '#E9B949', bottom: '#33475B', head: 'kufi', headCol: '#EAD9B0', capPat: '#2F6B5E', face: 'smile', arms: { l: [0.2, 0.12], r: [0.24, 0.14] } };

story({
  vo,
  tag: 'Verified care, close to home.',
  scenes: [
    { // 0: morning, Fatima has a fever
      bg: 'bedroomDay',
      draw(ctx, t, lt) {
        bed(ctx, 1000, 830, 560, { sheet: '#FFFFFF', frame: '#B07D52' });
        person(ctx, fatima({ x: 1180, y: 760, pose: 'lie', face: 'pain', fever: true, t, arms: { l: [0, 0.3], r: [0.1, 0.25] } }));
        blanket(ctx, 1000, 830, 560, '#F8BBD0', t);
        thermometer(ctx, 830, 650, 1.1, t);
        heatWaves(ctx, 780, 600, t);
        person(ctx, amina({ x: 640, y: 880, face: 'worry', look: 1, t, arms: { l: [-0.05, 0.34], r: [0.14, 0.16] } }));
      },
    },
    { // 1: finds a verified nurse nearby, books a home visit, pays her directly
      bg: 'homeDay',
      screen: { img: ['providers', 'book'], chip: 'Verified nurses near you' },
      draw(ctx, t, lt) {
        person(ctx, amina({ x: 720, y: 880, face: 'calm', look: 1, t, arms: { l: [0.1, 0.14], r: [-0.02, 0.12] }, phone: 'r', glow: '#FFFFFF' }));
      },
    },
    { // 2: the nurse arrives; malaria test booked, result on the phone
      bg: 'doorway',
      screen: { img: ['labs', 'records'], chip: 'Lab test · result in the app', chipCol: '#7C4DFF', at: 2.2 },
      draw(ctx, t, lt) {
        const walk = Math.min(1, lt / 1.8);
        person(ctx, nurse({ x: 1300 - 380 * walk, y: 880, pose: walk < 1 ? 'walk' : 'stand', face: 'smile', look: -1, t, arms: { l: [-0.04, 0.34], r: [0.04, 0.3] } }));
        person(ctx, amina({ x: 600, y: 880, face: 'smile', look: 1, t, arms: { l: [-0.05, 0.34], r: [0.12, 0.2] } }));
      },
    },
    { // 3: licensed pharmacy, delivered to the door
      bg: 'streetDay',
      screen: { img: ['pharmacy', 'orders'], chip: 'Licensed pharmacy · delivered' },
      draw(ctx, t, lt) {
        moto(ctx, 560 + lt * 60, 800, 1, t, rider);
      },
    },
    { // 4: comparing HMOs and asking to enrol
      bg: 'homeDay',
      screen: { img: 'insurance', chip: 'Accredited HMOs', scroll: [0, 330] },
      draw(ctx, t, lt) {
        person(ctx, amina({ x: 700, y: 870, pose: 'sit', face: 'calm', look: 1, t, arms: { l: [0.14, 0.12], r: [0.02, 0.1] }, phone: 'r', glow: '#FFFFFF' }));
      },
    },
    { // 5: giving blood at a centre found in the app; records, reminders, reward coins
      bg: 'clinic',
      screen: { img: ['donations', 'wallet'], chip: 'Donate blood · reward coins', chipCol: '#E53935', at: 1.2 },
      draw(ctx, t, lt) {
        person(ctx, amina({ x: 660, y: 870, pose: 'sit', face: 'smile', look: 1, t, arms: { l: [-0.04, 0.3], r: [0.22, 0.08] } }));
        bloodBag(ctx, 900, 420, 0.8, 0.2 + 0.6 * Math.min(1, lt / 5));
        coins(ctx, 680, 300, t);
      },
    },
    { // 6: Fatima well and playing; end card
      bg: 'sunset',
      draw(ctx, t, lt) {
        const hop = Math.abs(Math.sin(t * 3)) * 40;
        person(ctx, fatima({ x: 1060, y: 870 - hop, face: 'smile', look: -1, t, arms: { l: [-0.14, -0.1], r: [0.14, -0.1] } }));
        person(ctx, amina({ x: 840, y: 870, face: 'smile', look: 1, t, arms: { l: [-0.05, 0.34], r: [0.12, 0.2] } }));
        hearts(ctx, 950, 360, t);
      },
    },
  ],
});
