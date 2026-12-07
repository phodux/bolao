/* Leitor local de comprovantes: roda no próprio celular, sem internet e sem custo.
   1) O PaddleOCR (modelo aberto, empacotado na pasta ocr/) transforma a foto em linhas de texto.
   2) Este arquivo remonta as dezenas: o OCR erra espaços ("0304 05", "1 7"), mas as dezenas de um
      jogo vêm sempre em ordem crescente e com dois dígitos, e isso basta para separá-las. */
(function (G) {
  'use strict';

  /* ---------- motor de OCR (carregado só quando precisa) ---------- */
  let motor = null;
  async function carregar(base, aviso) {
    if (motor) return motor;
    aviso && aviso('Carregando o leitor (só na primeira vez, ~25 MB)…');
    const m = await import(base + 'ocr.mjs');
    m.ort.env.wasm.wasmPaths = base;          // arquivos .wasm locais, sem CDN
    m.ort.env.wasm.numThreads = 1;
    motor = await m.Ocr.create({ models: {
      detectionPath: base + 'ch_PP-OCRv4_det_infer.onnx',
      recognitionPath: base + 'ch_PP-OCRv4_rec_infer.onnx',
      dictionaryPath: base + 'ppocr_keys_v1.txt' } });
    return motor;
  }
  async function ocr(url, base, aviso) {
    const m = await carregar(base, aviso);
    aviso && aviso('Lendo o comprovante…');
    const r = await m.detect(url);
    const ts = Array.isArray(r) ? r : (r.texts || []);
    return ts.map(t => ({ text: String(t.text || ''), conf: +(t.mean ?? t.score ?? 1) }));
  }

  /* ---------- remontagem ---------- */
  const PARECE = { O: '0', o: '0', D: '0', Q: '0', '①': '1', I: '1', l: '1', i: '1', '|': '1', Z: '2', z: '2', S: '5', s: '5', B: '8', b: '6', G: '6', g: '9', q: '9' };
  const MODS = [['LOTOFAC', 'lotofacil'], ['LOTOMANIA', 'lotomania'], ['TIMEMANIA', 'timemania'], ['DUPLA', 'duplasena'], ['DIA DE SORTE', 'diadesorte'], ['MILIONARIA', 'maismilionaria'], ['QUINA', 'quina'], ['MEGA', 'megasena']];
  const norm = s => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();

  // linha de dezenas? devolve {letra, corpo, trocas} ou null
  function linhaDeNumeros(t) {
    let s = t.trim().replace(/[^ -~①À-ÿ]+\s*$/, '').trim();
    // marca d'água ("loteric", "su", "seu") colada no fim de uma linha de dezenas
    if (/^(?:[A-L]\s*[.,:;)]?\s*)?[\dOo①]/.test(s)) s = s.replace(/(?:[\s.,]*[A-Za-z]{2,})+[\s.]*$/, '');
    if (/CONC|LOTER|TOTAL|HORA|TERMINAL|R\$|OUT20|VALIDADE|RECIBO|PREMIO|MILHO|PARTIU|[-:]/.test(norm(s))) return null;
    let letra = '';
    const m = /^([A-L])(?:\s*[.,:;)]\s*|\s+)(?=[\dOoIl①])/.exec(s);
    if (m) { letra = m[1]; s = s.slice(m[0].length); }
    let trocas = 0, corpo = '';
    for (const ch of s) {
      if (/\d/.test(ch)) corpo += ch;
      else if (PARECE[ch]) { corpo += PARECE[ch]; trocas++; }
      else if (/[\s.,·]/.test(ch)) corpo += ' ';
      else trocas += 2;                                          // lixo
    }
    corpo = corpo.replace(/\s+/g, ' ').trim();
    const dig = corpo.replace(/ /g, '').length;
    if (dig < 4 || trocas * 3 > dig) return null;
    return { letra, corpo, trocas };
  }
  // divide "0304 05 07 1012" em dezenas crescentes; tolera um zero perdido ("1 02" = 01 02) e lixo
  function separar(corpo, antes, min, max) {
    const c = corpo, n = c.length, memo = new Map();
    function f(i, ult) {
      while (i < n && c[i] === ' ') i++;
      if (i >= n) return { custo: 0, nums: [] };
      const k = i * 128 + (ult + 1);
      if (memo.has(k)) return memo.get(k);
      let best = null;
      const tenta = (v, prox, custo) => {
        if (v < min || v > max || v <= ult) return;
        const r = f(prox, v); const tot = custo + r.custo;
        if (!best || tot < best.custo || (tot === best.custo && r.nums.length + 1 > best.nums.length)) best = { custo: tot, nums: [v, ...r.nums] };
      };
      if (/\d/.test(c[i])) {
        if (i + 1 < n && /\d/.test(c[i + 1])) tenta(+(c[i] + c[i + 1]), i + 2, 0);
        if (i + 1 < n && /\d/.test(c[i + 1])) for (const [p, q] of [[0, 1], [1, 0]]) for (const x of VIZ[c[i + p]] || '') {  // "83" > 80 -> 33
          const par = p ? c[i] + x : x + c[i + 1]; if (+(c[i] + c[i + 1]) > max || +(c[i] + c[i + 1]) <= ult) tenta(+par, i + 2, 1.8); }
        if (i + 2 < n && c[i + 1] === ' ' && /\d/.test(c[i + 2]) && (i + 3 >= n || c[i + 3] === ' ')) tenta(+(c[i] + c[i + 2]), i + 3, 0.6); // "1 7" -> 17
        if (i + 1 >= n || c[i + 1] === ' ') tenta(+c[i], i + 1, 1.5);
        if ((i + 1 >= n || c[i + 1] === ' ') && i > 0 && c[i - 1] === ' ' && ult >= 0) { const v = (Math.floor(ult / 10) + (+c[i] <= ult % 10 ? 1 : 0)) * 10 + +c[i]; if (v - ult <= 10) tenta(v, i + 1, 2); } // "18 9" -> 18 19                                     // "1 02" -> 01
      }
      const pula = f(i + 1, ult); const pc = pula.custo + 3;               // ignora um caractere
      if (!best || pc < best.custo) best = { custo: pc, nums: pula.nums };
      memo.set(k, best);
      return best;
    }
    return f(0, antes);
  }

  // dezena fora de ordem? tenta os dígitos parecidos (no papel, 8 vira 3, 0 ou 6 e assim por diante)
  const VIZ = { 8: '3069', 3: '8', 0: '86', 6: '58', 5: '6', 1: '7', 7: '1', 9: '8' };
  function consertar(nums, min, max) {
    const a = nums.slice();
    for (let i = 0; i < a.length; i++) {
      const lo = i ? a[i - 1] : min - 1, hi = i + 1 < a.length ? a[i + 1] : max + 1;
      if (a[i] > lo && a[i] < hi) continue;
      const d = String(a[i]).padStart(2, '0'); let achou = null;
      for (let p = 1; p >= 0 && achou === null; p--) for (const c of VIZ[d[p]] || '') {
        const v = +(p ? d[0] + c : c + d[1]); if (v > lo && v < hi && v >= min && v <= max) { achou = v; break; } }
      if (achou !== null) a[i] = achou;
    }
    return a;
  }

  // "CORACAO SAQ PAULO/SP SU" -> "SAQ PAULO/SP" (o app compara o time sem ligar para 1 letra trocada)
  const UFS = 'AC AL AM AP BA CE DF ES GO MA MG MS MT PA PB PE PI PR RJ RN RO RR RS SC SE SP TO'.split(' ');
  function timeDe(t) {
    let x = norm(t).replace(/^.*?CORA[CG]?A?O\s*/, '').replace(/[^A-Z0-9/ ]/g, ' ').replace(/\s+/g, ' ').trim();
    x = x.replace(/(\s+[A-Z]{1,2})+$/, m => / ?\/[A-Z]{2}$/.test(x) ? m : '').trim();
    const m = /^(.*?)\s*\/\s*([A-Z]{2})\b/.exec(x);
    if (m) return m[1] + '/' + m[2];
    const uf = x.slice(-2);                                   // "MANAUSAM" -> "MANAUS/AM"
    return UFS.includes(uf) && x.length > 4 ? x.slice(0, -2).trim() + '/' + uf : x;
  }
  const MESES = ['JANEIRO', 'FEVEREIRO', 'MARCO', 'ABRIL', 'MAIO', 'JUNHO', 'JULHO', 'AGOSTO', 'SETEMBRO', 'OUTUBRO', 'NOVEMBRO', 'DEZEMBRO'];

  function interpretar(linhas, tam) {   // tam(mod) -> {min,max,sz:[a,b]}
    const todo = norm(linhas.map(l => l.text).join('\n'));
    let mod = '', pos = Infinity;
    for (const [k, v] of MODS) { const i = todo.indexOf(k); if (i >= 0 && i < pos) { pos = i; mod = v; } }
    const cm = /CONC\D{0,4}(\d{4})/.exec(todo), am = /\bAT[EÉB3]\D{0,4}(\d{4})/.exec(todo);
    const ini = cm ? +cm[1] : 0, fim = am ? +am[1] : ini;
    const vm = [...todo.matchAll(/R\$\s*(\d{1,5})[.,:](\d{2})/g)].pop();
    const valor = vm ? +(vm[1] + '.' + vm[2]) : 0;

    const jogos = []; let atual = null;
    for (const l of linhas) {
      // as dezenas ficam acima do rodapé (lotérica, concurso, total, código de barras)
      if (jogos.length && /TERMINAL|CONC\s*\d|TOTAL|LOTERIC0|LOTERICO/.test(norm(l.text))) break;
      const nt = norm(l.text);
      // Timemania: cada jogo começa com "CORAÇÃO <time>"
      if (/CORA[CG]?A?O/.test(nt) && !/\d{2}/.test(nt)) { atual = { letra: '', nums: [], extra: timeDe(l.text), duvida: false }; jogos.push(atual); continue; }
      // Dia de Sorte: mês da sorte numa linha sem dezenas
      const mes = MESES.find(m => nt.includes(m));
      if (mes && atual && !/\d{2}/.test(nt) && !/\d{4}/.test(nt)) { atual.extra = mes[0] + mes.slice(1).toLowerCase().replace('marco', 'março'); continue; }
      const ln = linhaDeNumeros(l.text); if (!ln) continue;
      const T = tam(mod) || { min: 0, max: 99, sz: [1, 50] };
      const cheio = atual && atual.nums.length >= T.sz[1];
      const vazio = atual && !atual.nums.length;            // jogo aberto pelo "CORAÇÃO", ainda sem dezenas
      if (vazio && ln.letra) atual.letra = ln.letra;
      const cont = (!ln.letra || vazio) && atual && !cheio ? separar(ln.corpo, vazio ? -1 : atual.nums[atual.nums.length - 1], T.min, T.max) : null;
      const novo = separar(ln.corpo, -1, T.min, T.max);
      // continua o jogo se não há letra e a leitura como continuação é tão boa quanto a de jogo novo
      if (cont && cont.nums.length && cont.custo <= novo.custo + 0.01 && cont.nums.length >= novo.nums.length) {
        atual.nums.push(...cont.nums); atual.duvida ||= cont.custo > 1 || ln.trocas > 0;
      } else if (!ln.letra && atual && atual.nums.length < T.sz[0] && novo.nums.length && atual.nums.length + novo.nums.length <= T.sz[1]) {
        atual.nums.push(...novo.nums); atual.duvida = true;      // jogo incompleto: a linha é a continuação, mesmo fora de ordem
      } else if (novo.nums.length) {
        atual = { letra: ln.letra, nums: novo.nums, duvida: novo.custo > 1 || ln.trocas > 0 }; jogos.push(atual);
      }
    }
    const T = tam(mod) || { min: 0, max: 99 };
    for (let i = jogos.length - 1; i >= 0; i--) if (!jogos[i].nums.length) jogos.splice(i, 1);
    for (const j of jogos) if (j.nums.some((x, i) => i && x <= j.nums[i - 1])) j.nums = consertar(j.nums, T.min, T.max);
    if (!mod && jogos.length) { const n = jogos[0].nums.length; mod = n >= 15 && n <= 20 && jogos[0].nums.every(x => x <= 25) ? 'lotofacil' : ''; }
    return { mod, ini, fim: fim >= ini && fim - ini <= 40 ? fim : ini, valor, jogos };
  }

  G.Leitor = { ocr, interpretar, _int: { linhaDeNumeros, separar, timeDe } };
})(typeof window !== 'undefined' ? window : globalThis);
