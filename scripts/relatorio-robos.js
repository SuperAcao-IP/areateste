#!/usr/bin/env node
/* Relatório semanal dos robôs: quantos itens cada fonte entregou, por tipo (cursos ou vagas).

   Lê só arquivos do repositório (números agregados, sem dado pessoal):
     dados/historico-cursos.json   cursos por semana (campo "p" = em quais retratos o curso aparece)
     dados/historico-vagas.json    vagas por semana
     robo-vagas/dados/fontes/*.json  o que cada fonte do robô de vagas leu e aprovou na última busca
   Regras do relatório:
     - "entregou" = item que apareceu pela primeira vez no último retrato (e não estava no anterior);
     - o número vem por FONTE, que é o que os dados registram (não há contagem por robô);
     - quando não há dado para uma fonte, o relatório diz isso, sem estimar.
   Uso: node scripts/relatorio-robos.js [saida.html]   (sem argumento, mostra o texto no terminal) */
const fs = require("fs");
const path = require("path");

const RAIZ = path.join(__dirname, "..");
const ler = arq => { try{ return JSON.parse(fs.readFileSync(path.join(RAIZ, arq), "utf8")); }catch(_){ return null; } };
const esc = s => String(s == null ? "" : s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const fmt = n => (n || 0).toLocaleString("pt-BR");
const dataBR = iso => iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : "?";
const MANUAL = /^Cadastro/i;   // cadastro à mão na planilha: não é robô

/* por fonte: no portal agora, entraram e saíram entre os dois últimos retratos */
function porFonte(hist, campo){
  if(!hist || !hist.semanas || !hist.semanas.length) return null;
  const u = hist.semanas.length - 1, itens = hist[campo] || [];
  /* compara com o retrato mais perto de 7 dias antes do último (igual ao resumo semanal): um retrato extra no meio da semana não pode virar "desde ontem" */
  const dia = s => Date.parse(s + "T12:00:00Z");
  let a = -1, melhor = Infinity;
  for(let i = 0; i < u; i++){ const d = Math.abs((dia(hist.semanas[u]) - dia(hist.semanas[i])) / 864e5 - 7); if(d < melhor){ melhor = d; a = i; } }
  const tem = (c, i) => i >= 0 && (c.p || []).includes(i);
  const fontes = {};
  const f = c => (fontes[c.fonte || "Sem fonte"] = fontes[c.fonte || "Sem fonte"] || { agora: 0, novos: 0, sairam: 0 });
  itens.forEach(c => {
    if(tem(c, u)){ f(c).agora++; if(a >= 0 && Math.min(...c.p) > a) f(c).novos++; }   // mesma regra do resumo semanal: apareceu depois do retrato de comparação
    else if(tem(c, a)) f(c).sairam++;
  });
  return { de: a >= 0 ? hist.semanas[a] : null, ate: hist.semanas[u], fontes, comparavel: a >= 0 };
}

function montar(){
  const cursos = porFonte(ler("dados/historico-cursos.json"), "cursos");
  const vagas = porFonte(ler("dados/historico-vagas.json"), "vagas");
  const dirFontes = path.join(RAIZ, "robo-vagas", "dados", "fontes");
  let busca = null;
  try{
    const arq = fs.readdirSync(dirFontes).filter(x => /^\d{4}-\d{2}-\d{2}\.json$/.test(x)).sort().pop();
    if(arq) busca = { dia: arq.slice(0, 10), fontes: JSON.parse(fs.readFileSync(path.join(dirFontes, arq), "utf8")) };
  }catch(_){}

  const lacunas = [];
  const secao = (titulo, tipo, d) => {
    if(!d){ lacunas.push(`Sem histórico de ${tipo}.`); return { html: `<h2>${esc(titulo)}</h2><p>Sem dados.</p>`, txt: `${titulo}: sem dados.\n`, total: null }; }
    const periodo = d.comparavel ? `retrato de ${dataBR(d.de)} para ${dataBR(d.ate)}` : `retrato de ${dataBR(d.ate)} (sem retrato anterior para comparar)`;
    const linhas = Object.entries(d.fontes).sort((x, y) => y[1].novos - x[1].novos || y[1].agora - x[1].agora);
    const tot = linhas.reduce((s, [, v]) => ({ agora: s.agora + v.agora, novos: s.novos + v.novos, sairam: s.sairam + v.sairam }), { agora: 0, novos: 0, sairam: 0 });
    const rot = nome => nome + (MANUAL.test(nome) ? " (cadastro manual, não é robô)" : "");
    const html = `<h2>${esc(titulo)} <small>· ${esc(periodo)}</small></h2><table>` +
      `<tr><th>Fonte</th><th>Novos</th><th>Saíram</th><th>No portal agora</th></tr>` +
      linhas.map(([n, v]) => `<tr><td>${esc(rot(n))}</td><td><b>${d.comparavel ? fmt(v.novos) : "–"}</b></td><td>${d.comparavel ? fmt(v.sairam) : "–"}</td><td>${fmt(v.agora)}</td></tr>`).join("") +
      `<tr class="tot"><td>Total</td><td>${d.comparavel ? fmt(tot.novos) : "–"}</td><td>${d.comparavel ? fmt(tot.sairam) : "–"}</td><td>${fmt(tot.agora)}</td></tr></table>`;
    const txt = `${titulo} (${periodo})\n` + linhas.map(([n, v]) => `  ${rot(n)}: ${d.comparavel ? v.novos : "–"} novos, ${d.comparavel ? v.sairam : "–"} saíram, ${v.agora} no portal`).join("\n") + `\n  Total: ${tot.novos} novos, ${tot.sairam} saíram, ${tot.agora} no portal\n`;
    return { html, txt, total: tot };
  };
  const c = secao("Cursos", "cursos", cursos), v = secao("Vagas", "vagas", vagas);

  /* de onde vêm os cursos: quem tem robô mostra lidos e aprovados pelo filtro; quem é consulta ao vivo ou manual diz isso */
  const st = ler("dados/status-catalogos.json");
  const porNome = {}; ((st && st.fontes) || []).forEach(f => { porNome[f.chave] = f; });
  const ROB = [["aprendaMais", "Aprenda Mais · MEC", "site do portal do MEC (turma vigente)"], ["ifmg", "+IFMG", "site mais.ifmg.edu.br"],
    ["mundi", "Mundi · IFSul", "página mundi.ifsul.edu.br"], ["bradesco", "Fundação Bradesco", "site ev.org.br"], ["evg", "Escola Virtual de Governo", "exportação oficial (CSV) do catálogo da EVG"]];
  const linhasOrigem = ROB.map(([k, nome, como]) => {
    const f = porNome[k];
    if(!f) return { nome, como, robo: true, sit: "sem registro da última execução", lidos: "–", aprov: "–", novos: "–" };
    if(f.status !== "ok") return { nome, como, robo: true, sit: f.status === "falhou" ? "FALHOU: " + (f.motivo || "") : "não coletada (vale a versão anterior)", lidos: "–", aprov: fmt(f.visiveis), novos: "–", ruim: true };
    return { nome, como, robo: true, sit: "ok", lidos: fmt(f.lidos), aprov: fmt(f.visiveis), novos: `${fmt(f.novosLidos)} lidos → ${fmt(f.novosAprovados)} aprovados` };
  });
  /* cursos presenciais do Senai e do Senac: vêm de dados/unidades.js (mapa), não dos catálogos online */
  let unid = [];
  try{ unid = new Function(fs.readFileSync(path.join(RAIZ, "dados", "unidades.js"), "utf8") + "\nreturn UNIDADES;")(); }catch(_){}
  const resumoUnid = inst => { const u = unid.filter(x => x.inst === inst); return { unidades: u.length, cursos: u.reduce((s, x) => s + (x.cursos || []).length, 0) }; };
  const senai = resumoUnid("Senai"), senac = resumoUnid("Senac");
  const OUTRAS = [
    ["Trampolim SP", "consulta ao vivo à API do Trampolim (sem robô); passa pelo filtro de perfil do programa"],
    ["Sebrae SP", "consulta ao vivo à loja do Sebrae (sem robô); só cursos gratuitos"],
    ["Senai", `robô do mapa no GitHub (domingo): ${senai.unidades} unidades, ${senai.cursos} cursos presenciais gratuitos no mapa`],
    ["Senac", `coleta só no computador da equipe (segunda; o GitHub é bloqueado pelo site): ${senac.unidades} unidades, ${senac.cursos} cursos com bolsa no mapa`],
    ["Cadastro do programa", "planilha preenchida à mão pela equipe (não é robô)"]
  ];
  if(unid.length && !senac.cursos) lacunas.push("Senac: nenhum curso do Senac está no portal (só as unidades). A coleta de cursos com bolsa do Senac roda no computador da equipe e precisa publicar neste repositório.");
  const dataSt = st ? dataBR(st.atualizado) : "?";
  const htmlOrigem = `<h2>De onde vêm os cursos <small>· robôs de catálogo, última execução em ${esc(dataSt)}</small></h2>` +
    `<p style="color:#5C5B5F">"Lidos" = cursos que o robô encontrou no site de origem. "Aprovados" = os que o filtro de público deixou aparecer no portal. Os "novos" são os que apareceram desde a execução anterior.</p>` +
    `<table><tr><th>Fonte</th><th>Como chega</th><th>Lidos</th><th>Aprovados</th><th>Novos</th><th>Situação</th></tr>` +
    linhasOrigem.map(l => `<tr><td>${esc(l.nome)}</td><td>robô · ${esc(l.como)}</td><td>${l.lidos}</td><td><b>${l.aprov}</b></td><td>${esc(l.novos)}</td><td${l.ruim ? ' class="lac"' : ""}>${esc(l.sit)}</td></tr>`).join("") +
    OUTRAS.map(([n, como]) => `<tr><td>${esc(n)}</td><td colspan="5">${esc(como)}</td></tr>`).join("") + "</table>";
  const txtOrigem = `De onde vêm os cursos (robôs de catálogo, última execução em ${dataSt})\n` +
    linhasOrigem.map(l => `  ${l.nome} [robô: ${l.como}]: ${l.lidos} lidos, ${l.aprov} aprovados, novos ${l.novos}, ${l.sit}`).join("\n") + "\n" +
    OUTRAS.map(([n, como]) => `  ${n}: ${como}`).join("\n") + "\n";
  if(!st) lacunas.push("Sem registro da última execução do robô de catálogos (dados/status-catalogos.json).");
  else linhasOrigem.filter(l => l.ruim).forEach(l => lacunas.push(`${l.nome}: ${l.sit}`));
  lacunas.push("Trampolim SP e Sebrae SP são consultados ao vivo: não há registro de quantos cursos foram lidos e quantos o filtro aprovou, só o retrato semanal do que aparece no portal.");

  /* o que o robô de vagas do GitHub leu em cada fonte na última busca (nível "por robô"; separado do quadro acima) */
  let htmlBusca = "", txtBusca = "";
  if(busca){
    const linhas = Object.entries(busca.fontes);
    htmlBusca = `<h2>Robô de vagas (GitHub) <small>· busca de ${dataBR(busca.dia)}</small></h2><table><tr><th>Fonte</th><th>Situação</th><th>Lidas</th><th>Aprovadas pelo filtro</th></tr>` +
      linhas.map(([n, s]) => `<tr><td>${esc(n)}</td><td>${s.status === "OK" ? "ok" : "<b>" + esc(s.status || "sem resposta") + "</b> " + esc(s.motivo || "")}</td><td>${fmt(s.vagas)}</td><td><b>${fmt(s.aprovadas)}</b></td></tr>`).join("") + "</table>";
    txtBusca = `Robô de vagas (GitHub), busca de ${dataBR(busca.dia)}\n` + linhas.map(([n, s]) => `  ${n}: ${s.status}, ${s.vagas} lidas, ${s.aprovadas} aprovadas`).join("\n") + "\n";
  }else lacunas.push("Sem registro da última busca do robô de vagas (robo-vagas/dados/fontes).");

  /* lacunas conhecidas: fontes que deveriam existir e não aparecem nos dados */
  const nomesVagas = Object.keys(vagas ? vagas.fontes : {});
  ["LinkedIn", "Indeed"].forEach(n => { if(!nomesVagas.some(x => x.toLowerCase().includes(n.toLowerCase()))) lacunas.push(`Nenhuma vaga de ${n} no portal: o robô do computador não deixou resultado (confira se a tarefa rodou).`); });
  if(busca) Object.entries(busca.fontes).forEach(([n, s]) => { if(s.status !== "OK") lacunas.push(`${n}: ${s.status} ${s.motivo || ""}`.trim()); });
  if(!(vagas && vagas.comparavel)) lacunas.push("Vagas: só há um retrato, não dá para contar o que entrou na semana.");

  const hoje = new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10);
  const titulo = `Robôs SuperAção SP · entregas da semana · ${dataBR(hoje)}`;
  const resumo = (t, nome, novos) => t.total ? `${fmt(t.total.novos)} ${nome} ${novos}` : `${nome}: sem dados`;
  const html = `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>${esc(titulo)}</title>
<style>body{font:15px Arial,sans-serif;color:#002D4D}table{border-collapse:collapse;margin:6px 0 14px}th,td{padding:5px 14px 5px 0;text-align:left;border-bottom:1px solid #E3E6EA}th{color:#5C5B5F;font-weight:600}h2{margin:18px 0 4px;font-size:18px;color:#003A79}small{font-weight:400;color:#5C5B5F;font-size:13px}.tot td{font-weight:700;border-top:2px solid #0C63AA}.lac{color:#B06F0B}</style></head>
<body><h1 style="font-size:22px;color:#002D4D">${esc(titulo)}</h1>
<p style="color:#5C5B5F">"Novos" = itens que apareceram pela primeira vez no último retrato. Os números vêm por fonte, que é como os dados são registrados.</p>
${htmlOrigem}${c.html}${v.html}${htmlBusca}
<h2>Lacunas nos dados</h2>${lacunas.length ? `<ul class="lac">${lacunas.map(l => `<li>${esc(l)}</li>`).join("")}</ul>` : "<p>Nenhuma lacuna encontrada.</p>"}
</body></html>`;
  const txt = `${titulo}\n\n${txtOrigem}\n${c.txt}\n${v.txt}\n${txtBusca}\nLacunas:\n${lacunas.length ? lacunas.map(l => "  - " + l).join("\n") : "  nenhuma"}\n`;
  return { titulo, html, txt, resumo: `${resumo(c, "cursos", "novos")}, ${resumo(v, "vagas", "novas")}` };
}

const r = montar();
const saida = process.argv[2];
if(saida){ fs.writeFileSync(saida, r.html, "utf8"); console.log(r.titulo + " · " + r.resumo + " → " + saida); }
else console.log(r.txt);
