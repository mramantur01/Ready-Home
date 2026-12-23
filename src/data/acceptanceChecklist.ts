// What the client checks before accepting a renovation stage in the cabinet.
// Plain quality checks a non-specialist can do on site; keys are stable ids stored with the acceptance.
import type { Lang } from '../types.ts';

type Item = { key: string; ru: string; en: string };

const LIST: Record<string, Item[]> = {
  demolition: [
    { key: 'removed', ru: 'Старые покрытия сняты полностью', en: 'Old finishes fully removed' },
    { key: 'debris', ru: 'Строительный мусор вывезен', en: 'Debris taken away' },
    { key: 'intact', ru: 'Трубы и проводка, которые оставляем, не повреждены', en: 'Pipes and wiring that stay are intact' },
  ],
  engineering_rough: [
    { key: 'plan', ru: 'Точки розеток, света и воды — как в согласованной схеме', en: 'Sockets, lights and water points match the agreed plan' },
    { key: 'pressure', ru: 'Водопровод проверен давлением (опрессовка) при мне или есть фото', en: 'Water pipes pressure-tested (seen or photographed)' },
    { key: 'photos', ru: 'Есть фото трасс до закрытия стен', en: 'Photos of the routes before walls are closed' },
  ],
  walls_rough: [
    { key: 'flat', ru: 'Стены ровные: под 2-метровым правилом нет больших зазоров', en: 'Walls are flat under a 2 m straightedge' },
    { key: 'corners', ru: 'Углы ровные и прямые', en: 'Corners are straight and square' },
    { key: 'cracks', ru: 'Нет трещин, отслоений и пустот при простукивании', en: 'No cracks, peeling or hollow spots' },
  ],
  floor_rough: [
    { key: 'flat', ru: 'Стяжка ровная, без трещин', en: 'Screed is level, no cracks' },
    { key: 'waterproof', ru: 'Гидроизоляция в санузле заведена на стены', en: 'Bathroom waterproofing goes up the walls' },
    { key: 'slope', ru: 'Есть уклон к трапу (если он предусмотрен)', en: 'Slope towards the floor drain (if there is one)' },
  ],
  tiling: [
    { key: 'joints', ru: 'Швы ровные и одинаковой ширины', en: 'Joints straight and even' },
    { key: 'hollow', ru: 'Плитка не звучит пусто при простукивании', en: 'Tiles do not sound hollow when tapped' },
    { key: 'grout', ru: 'Затирка без пропусков и пятен', en: 'Grout complete, no stains' },
    { key: 'layout', ru: 'Раскладка и плитка — как выбрали', en: 'Layout and tile as chosen' },
  ],
  walls_finish: [
    { key: 'color', ru: 'Цвет и покрытие — как выбрали', en: 'Colour and finish as chosen' },
    { key: 'light', ru: 'При боковом свете нет полос, пятен и неровностей', en: 'No streaks, patches or bumps in side light' },
    { key: 'edges', ru: 'Ровные края у потолка, розеток и откосов', en: 'Clean edges at ceiling, sockets and reveals' },
  ],
  ceiling: [
    { key: 'flat', ru: 'Потолок ровный, без провисаний и волн', en: 'Ceiling is flat, no sagging' },
    { key: 'lights', ru: 'Светильники стоят по плану', en: 'Lights placed as planned' },
    { key: 'joints', ru: 'Стыки и углы аккуратные', en: 'Joints and corners neat' },
  ],
  floor_finish: [
    { key: 'squeak', ru: 'Пол не скрипит и не прогибается', en: 'Floor does not squeak or flex' },
    { key: 'skirting', ru: 'Плинтус плотно прилегает', en: 'Skirting fits tightly' },
    { key: 'joints', ru: 'Стыки и пороги между комнатами аккуратные', en: 'Joints and thresholds neat' },
  ],
  doors: [
    { key: 'close', ru: 'Двери закрываются плотно, без трения и самооткрывания', en: 'Doors close fully, no rubbing or swinging open' },
    { key: 'hardware', ru: 'Ручки, замки и петли работают', en: 'Handles, locks and hinges work' },
    { key: 'trim', ru: 'Наличники без щелей', en: 'Trims without gaps' },
  ],
  engineering_finish: [
    { key: 'power', ru: 'Все розетки и свет работают', en: 'All sockets and lights work' },
    { key: 'leaks', ru: 'Смесители и трубы без протечек', en: 'Taps and pipes do not leak' },
    { key: 'drain', ru: 'Вода уходит быстро, без запаха', en: 'Water drains fast, no smell' },
  ],
  cleaning: [
    { key: 'dust', ru: 'Пыль и мусор убраны', en: 'Dust and debris cleaned' },
    { key: 'glass', ru: 'Окна, зеркала и сантехника чистые', en: 'Windows, mirrors and fixtures clean' },
  ],
};

const GENERIC: Item[] = [
  { key: 'scope', ru: 'Работы этапа выполнены полностью', en: 'All work of the stage is done' },
  { key: 'quality', ru: 'Качество устраивает', en: 'Quality is acceptable' },
  { key: 'photos', ru: 'Фото этапа есть в кабинете', en: 'Stage photos are in the cabinet' },
];

export function checklistFor(stageId: string): Item[] {
  return LIST[stageId] || GENERIC;
}

export function checklistLabel(item: Item, lang: Lang): string {
  return lang === 'en' ? item.en : item.ru;
}
