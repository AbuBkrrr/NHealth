// "3:07 AM": Musa tells how N-Health got his mother help at night. Narration: vo.json / audio/vo.wav.
import { story, person, bed, blanket, ambulance, bloodBag, breathLines, questionMarks, hearts, SKIN } from './lib/storybook.js';

const vo = await fetch('vo.json').then((r) => r.json());

const musa = (o) => ({ s: 520, skin: SKIN.musa, top: '#F4F1EA', sleeve: '#F4F1EA', bottom: '#E8E2D4', trim: '#B8963E', robe: true, beard: true, head: 'kufi', headCol: '#F0E9D8', capPat: '#2F4E8C', seed: 1, ...o });
const mama = (o) => ({ s: 480, skin: SKIN.mama, top: '#6E3D8F', sleeve: '#6E3D8F', bottom: '#5A2F75', robe: true, female: true, head: 'gele', headCol: '#B83B7A', seed: 2, ...o });
const nurse = (o) => ({ s: 500, skin: SKIN.nurse, top: '#5DA9D6', sleeve: '#5DA9D6', bottom: '#3B86B8', plain: true, head: 'nurse-hijab', headCol: '#2F6E99', seed: 3, badge: '#fff', ...o });
const doctor = (o) => ({ s: 540, skin: SKIN.doctor, top: '#FFFFFF', sleeve: '#FFFFFF', bottom: '#33475B', robe: true, plain: true, glasses: true, head: 'hair', seed: 4, badge: '#1A73E8', ...o });

story({
  vo,
  tag: 'Healthcare in your hand.',
  scenes: [
    { // 0: night, mother struggling to breathe; Musa wakes
      bg: 'bedroomNight',
      draw(ctx, t, lt) {
        bed(ctx, 960, 820, 640, { sheet: '#C9D6EA', frame: '#4A3B30' });
        person(ctx, mama({ x: 1170, y: 748, s: 470, pose: 'lie', face: 'pain', fast: true, t, arms: { l: [-0.02, 0.3], r: [0.12, 0.2] } }));
        blanket(ctx, 960, 820, 640, '#3E5F8F', t, true);
        breathLines(ctx, 650, 640, t);
        const up = Math.min(1, lt / 1.6);
        person(ctx, musa({ x: 1300, y: 870, s: 540, pose: 'stand', face: 'worry', look: -1, t, lean: -0.03 * up, arms: { l: [-0.12, 0.2 + 0.1 * (1 - up)], r: [0.03, 0.34] } }));
      },
    },
    { // 1: street, calling everyone, nobody answers
      bg: 'streetNight',
      draw(ctx, t, lt) {
        const x = 960 + Math.sin(lt * 1.3) * 140;
        person(ctx, musa({ x, y: 860, pose: 'walk', face: 'worry', look: Math.cos(lt * 1.3) > 0 ? 1 : -1, t, arms: { l: [-0.04, 0.34], r: [-0.04, -0.06] }, phone: 'r', glow: '#FFB4A8' }));
        questionMarks(ctx, x, 260, t);
      },
    },
    { // 2: one tap in N-Health
      bg: 'bedroomNight',
      screen: { img: 'emergency', chip: 'Emergency · one tap', chipCol: '#E53935', tap: 1.0 },
      draw(ctx, t, lt) {
        person(ctx, musa({ x: 720, y: 880, face: 'calm', look: 1, t, arms: { l: [0.1, 0.12], r: [-0.02, 0.1] }, phone: 'r', glow: '#FFFFFF' }));
      },
    },
    { // 3: the ambulance is coming; you can watch it on the way
      bg: 'road',
      screen: { img: ['emergency', 'inst_er'], chip: 'Ambulance on the way', chipCol: '#E53935', scroll: [0, 200] },
      draw(ctx, t, lt) {
        ambulance(ctx, 640 + lt * 40, 860, 1.1, t);
      },
    },
    { // 4: hospital; blood donors and a blood bank found
      bg: 'ward',
      screen: { img: 'donations', chip: 'Blood donors & blood banks', chipCol: '#E53935', scroll: [120, 520] },
      draw(ctx, t, lt) {
        bed(ctx, 780, 820, 560, { sheet: '#FFFFFF', frame: '#8B9AA8' });
        person(ctx, mama({ x: 960, y: 748, s: 430, pose: 'lie', face: 'sleep', t, arms: { l: [-0.02, 0.3], r: [0.1, 0.25] } }));
        blanket(ctx, 780, 820, 560, '#7FB7E6', t);
        person(ctx, doctor({ x: 1180, y: 880, face: 'calm', look: -1, t, arms: { l: [-0.12, 0.24], r: [0.05, 0.3] } }));
        person(ctx, nurse({ x: 530, y: 880, s: 470, face: 'calm', look: 1, t, arms: { l: [-0.03, 0.32], r: [0.16, 0.08] } }));
        bloodBag(ctx, 1000, 330 + Math.sin(t) * 4, 0.9, 0.4 + 0.5 * Math.min(1, lt / 4));
      },
    },
    { // 5: weeks later at home; pharmacy, doctor, reminders
      bg: 'homeDay',
      screen: { img: ['pharmacy', 'book', 'records'], chip: 'Medicines · check-ups · reminders' },
      draw(ctx, t, lt) {
        person(ctx, mama({ x: 580, y: 870, s: 470, pose: 'sit', face: 'smile', look: 1, t, arms: { l: [0.02, 0.3], r: [0.1, 0.26] } }));
        person(ctx, musa({ x: 850, y: 870, face: 'smile', look: -1, t, arms: { l: [-0.1, 0.18], r: [0.05, 0.34] }, phone: 'l', glow: '#BFDBFF' }));
      },
    },
    { // 6: mother and son, her hand in his
      bg: 'sunset',
      draw(ctx, t, lt) {
        person(ctx, mama({ x: 860, y: 870, s: 480, face: 'smile', look: 1, t, arms: { l: [-0.05, 0.34], r: [0.12, 0.3] } }));
        person(ctx, musa({ x: 1080, y: 870, face: 'smile', look: -1, t, arms: { l: [-0.13, 0.32], r: [0.05, 0.34] } }));
        hearts(ctx, 970, 330, t);
      },
    },
    { bg: 'sunset', draw() {} }, // 7: end card (drawn by the storybook)
  ],
});
