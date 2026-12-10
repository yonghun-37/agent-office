import { GOWNING_VARIANTS, type GowningChoice } from './gowning.ts';

export function gowningPicker(name: string, initial: GowningChoice | undefined, select: (choice: GowningChoice) => void) {
  const group = document.createElement('fieldset');
  group.className = 'gowning-picker';
  const legend = document.createElement('legend');
  legend.textContent = '방진복 착용 동작';
  const options = document.createElement('div');
  options.className = 'gowning-options';
  group.append(legend, options);
  const inputs = new Map<GowningChoice, HTMLInputElement>();
  for (const option of [{id: 'random', label: '무작위'} as const, ...GOWNING_VARIANTS]) {
    const {id, label} = option;
    const tile = document.createElement('label');
    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = name;
    radio.value = id;
    radio.addEventListener('change', () => select(id));
    const image = document.createElement('span');
    image.setAttribute('aria-hidden', 'true');
    if (id === 'random') {
      image.className = 'gowning-die';
      image.textContent = '⚄';
      tile.title = '입실할 때마다 동작을 무작위로 선택합니다.';
    } else {
      image.className = 'gowning-loop';
      image.style.animationDuration = (option.frames / 24) + 's';
      image.style.backgroundImage = `url('/assets/characters/gowning/${id}.webp')`;
    }
    const caption = document.createElement('span');
    caption.textContent = label;
    tile.append(radio, image, caption);
    options.append(tile);
    inputs.set(id, radio);
  }
  function set(choice: GowningChoice = 'random') {
    const input = inputs.get(choice) ?? inputs.get('random')!;
    input.checked = true;
  }
  set(initial);
  return {group, set};
}
