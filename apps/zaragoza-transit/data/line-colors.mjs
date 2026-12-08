// Ayuntamiento de Zaragoza, estilos WMS de MU3_lineas_bus y MU3_lineas_tranvia.
// https://www.zaragoza.es/web/espacio-de-datos/servicio/catalogo/4006
const colors = new Map([
  ['21', '#4cce39'],
  ['22', '#6829e7'],
  ['23', '#afee6c'],
  ['25', '#c958db'],
  ['28', '#1fc2c8'],
  ['29', '#db413c'],
  ['30', '#b3d07a'],
  ['31', '#b435e3'],
  ['32', '#3592d8'],
  ['33', '#e25b69'],
  ['34', '#7ccdb1'],
  ['35', '#80ef80'],
  ['36', '#f0456d'],
  ['38', '#c92acc'],
  ['39', '#7ae453'],
  ['40', '#e5a65a'],
  ['41', '#c82db6'],
  ['42', '#ede87f'],
  ['43', '#5bbdd1'],
  ['44', '#c84b15'],
  ['50', '#e25ac0'],
  ['51', '#1922c8'],
  ['52', '#38e850'],
  ['53', '#c9df73'],
  ['54', '#76d28e'],
  ['55', '#e67f36'],
  ['56', '#d9b15a'],
  ['57', '#94e860'],
  ['58', '#23d3ad'],
  ['59', '#e24ea9'],
  ['60', '#d57663'],
  ['C1', '#4dabd3'],
  ['C4', '#cc6a8d'],
  ['CI1', '#58c993'],
  ['CI2', '#d03882'],
  ['CI3', '#bec838'],
  ['CI4', '#6ca4ee'],
  ['ESP', '#4679e8'],
  ['L1', '#e31a1c'],
  ['N1', '#977fed'],
  ['N2', '#8696dc'],
  ['N3', '#19e165'],
  ['N4', '#29d5c7'],
  ['N5', '#8434df'],
  ['N6', '#6356ed'],
  ['N7', '#ddca73'],
]);

export function getLineColors(code) {
  const background = colors.get(code.toUpperCase());
  if (!background) return null;

  const [red, green, blue] = background.slice(1).match(/../g).map((hex) => {
    const channel = Number.parseInt(hex, 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  const luminance = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  const blackContrast = (luminance + 0.05) / 0.05;
  const whiteContrast = 1.05 / (luminance + 0.05);
  return { background, foreground: blackContrast >= whiteContrast ? '#000' : '#fff' };
}
