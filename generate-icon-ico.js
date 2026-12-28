// Gera todos os icones do app a partir de assets/. Uso: node generate-icon-ico.js
// icone-1024.png e o buraco negro do painel Nucleo; de 48px para baixo ele vira borrao, entao entra o simbolo vetorial.
const sharp = require('sharp');
const fs = require('fs');
const path = require('path');

const raiz = (p) => path.join(__dirname, p);
const FUNDO = '#050807';
const simbolo = fs.readFileSync(raiz('assets/simbolo.svg'), 'utf8').replace(/^<svg[^>]*>|<\/svg>\s*$/g, '');

// raio: canto arredondado em fracao do lado (0 = quadrado cheio, o celular recorta sozinho)
async function icone(lado, raio) {
  const canto = Math.round(lado * raio);
  if (lado <= 48) {
    return sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${lado}" height="${lado}" viewBox="-2 -1 68 68" color="#6EE7B7"><rect x="-2" y="-1" width="68" height="68" rx="${68 * raio}" fill="${FUNDO}"/>${simbolo}</svg>`)).png().toBuffer();
  }
  const mascara = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${lado}" height="${lado}"><rect width="${lado}" height="${lado}" rx="${canto}"/></svg>`);
  return sharp(raiz('assets/icone-1024.png')).resize(lado).ensureAlpha().composite([{ input: mascara, blend: 'dest-in' }]).png().toBuffer();
}

// .ico com varios tamanhos (o Windows aceita entradas em PNG)
function montarIco(imagens) {
  const cabeca = Buffer.alloc(6 + 16 * imagens.length);
  cabeca.writeUInt16LE(1, 2);
  cabeca.writeUInt16LE(imagens.length, 4);
  let pos = cabeca.length;
  imagens.forEach(({ lado, dados }, i) => {
    const e = 6 + i * 16;
    cabeca.writeUInt8(lado % 256, e);
    cabeca.writeUInt8(lado % 256, e + 1);
    cabeca.writeUInt16LE(1, e + 4);
    cabeca.writeUInt16LE(32, e + 6);
    cabeca.writeUInt32LE(dados.length, e + 8);
    cabeca.writeUInt32LE(pos, e + 12);
    pos += dados.length;
  });
  return Buffer.concat([cabeca, ...imagens.map((i) => i.dados)]);
}

(async () => {
  for (const [nome, lado, raio] of [['favicon-16', 16, 0.2], ['favicon-32', 32, 0.2], ['icon-64', 64, 0.2], ['icon-192', 192, 0], ['icon', 256, 0], ['icon-512', 512, 0]]) {
    fs.writeFileSync(raiz(`public/${nome}.png`), await icone(lado, raio));
  }
  const ico = [];
  for (const lado of [16, 20, 24, 32, 40, 48, 64, 128, 256]) ico.push({ lado, dados: await icone(lado, 0.2) });
  fs.writeFileSync(raiz('public/icon.ico'), montarIco(ico));
  console.log('Icones gerados em public/');
})();
