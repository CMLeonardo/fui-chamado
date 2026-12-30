import { UNIVERSITIES, type UniversityId } from "@fui-chamado/shared";

/** Dados de uma chamada congelados na fila (ver claim em queue.ts). */
export interface AlertCall {
  universityId: UniversityId;
  callNumber: number | null;
  title: string;
  sourceUrl: string;
  documentUrl: string | null;
  deadlineDate: string | null;
  deadlineTime: string | null;
  deadlineConfidence: "high" | "low" | null;
}
export interface Content {
  subject: string;
  html: string;
  text: string;
}

const ENTITIES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const escape = (value: string) => value.replace(/[&<>"']/g, (c) => ENTITIES[c]!);
/** Uma linha só: título com quebras não pode simular outros trechos do e-mail. */
const oneLine = (value: string) => value.replace(/[\s\p{Cc}]+/gu, " ").trim();
const acronym = (id: UniversityId) => UNIVERSITIES.find((u) => u.id === id)!.acronym;

function layout(blocks: string[], footer: string): string {
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"></head>
<body style="margin:0;padding:24px;background:#f5f5f2;font-family:Arial,sans-serif;font-size:16px;line-height:1.5;color:#1c1c1a">
<div style="max-width:560px;margin:0 auto;padding:24px;background:#fff">
<p style="margin-top:0"><strong>Fui Chamado?</strong></p>
${blocks.join("\n")}
<hr style="border:0;border-top:1px solid #ddd;margin:24px 0">
<p style="font-size:13px;color:#555">${footer}</p>
</div></body></html>`;
}
const paragraph = (text: string) => `<p>${escape(text)}</p>`;
const button = (url: string, label: string) =>
  `<p><a href="${escape(url)}" style="display:inline-block;padding:12px 20px;background:#1a4d8f;color:#fff;text-decoration:none">${escape(label)}</a></p>`;
const link = (url: string, label: string) => `<a href="${escape(url)}">${escape(label)}</a>`;

const INDEPENDENT = "O Fui Chamado? é um serviço gratuito e independente, sem vínculo com o MEC ou com as universidades.";

function manageFooter(manageUrl: string): { html: string; text: string } {
  return {
    html: `${escape(INDEPENDENT)}<br>${link(manageUrl, "Mudar universidades ou parar de receber")}. Não encaminhe este e-mail: o link dá acesso ao seu cadastro.`,
    text: `${INDEPENDENT}\nMudar universidades ou parar de receber: ${manageUrl}\nNão encaminhe este e-mail: o link dá acesso ao seu cadastro.`,
  };
}

function deadlineText(call: AlertCall): string {
  if (call.deadlineConfidence !== "high" || !call.deadlineDate) {
    return "Prazo: não conseguimos confirmar a data. Confira no site oficial o quanto antes.";
  }
  const date = call.deadlineDate.split("-").reverse().join("/");
  return call.deadlineTime
    ? `Prazo informado: ${date}, às ${call.deadlineTime} (horário de Brasília).`
    : `Prazo informado: ${date}. Confira o horário no documento oficial.`;
}

function alertSubject(calls: AlertCall[]): string {
  const names = [...new Set(calls.map((c) => acronym(c.universityId)))];
  const [first] = calls;
  if (calls.length === 1) {
    return first!.callNumber
      ? `${names[0]} publicou a ${first!.callNumber}ª chamada: confira a lista`
      : `${names[0]} publicou uma nova chamada: confira a lista`;
  }
  if (names.length === 1) return `${names[0]} publicou ${calls.length} chamadas: confira as listas`;
  return `${names.slice(0, -1).join(", ")} e ${names.at(-1)} publicaram novas chamadas: confira as listas`;
}

export function alertEmail(calls: AlertCall[], manageUrl: string): Content {
  const notice =
    "Não sabemos se você foi chamado: avisamos apenas que a lista saiu. Procure seu nome na lista e siga o documento oficial da universidade, que é o que vale.";
  const footer = manageFooter(manageUrl);
  const items = calls.map((call) => ({
    heading: `${acronym(call.universityId)}: ${oneLine(call.title)}`,
    deadline: deadlineText(call),
    ...call,
  }));
  return {
    subject: alertSubject(calls),
    html: layout(
      [
        ...items.map(
          (i) =>
            `<h2 style="font-size:18px;margin-bottom:4px">${escape(i.heading)}</h2>${paragraph(i.deadline)}${button(i.sourceUrl, "Abrir página oficial")}${
              i.documentUrl ? `<p>${link(i.documentUrl, "Abrir o documento publicado")}</p>` : ""
            }`,
        ),
        `<p><strong>${escape(notice)}</strong></p>`,
      ],
      footer.html,
    ),
    text: [
      ...items.map((i) =>
        [i.heading, i.deadline, `Página oficial: ${i.sourceUrl}`, i.documentUrl && `Documento: ${i.documentUrl}`].filter(Boolean).join("\n"),
      ),
      notice,
      footer.text,
    ].join("\n\n"),
  };
}

export function confirmEmail(confirmUrl: string): Content {
  const intro = "Recebemos um pedido para avisar este endereço quando universidades publicarem novas chamadas da lista de espera do Sisu.";
  const action = "Para começar a receber, abra a página e confirme. O link vale por 48 horas.";
  const ignore = "Se não foi você, ignore este e-mail: sem confirmação, o cadastro é apagado.";
  return {
    subject: "Confirme seu cadastro no Fui Chamado?",
    html: layout([paragraph(intro), paragraph(action), button(confirmUrl, "Confirmar cadastro"), paragraph(ignore)], escape(INDEPENDENT)),
    text: [intro, action, confirmUrl, ignore, INDEPENDENT].join("\n\n"),
  };
}

export function manageEmail(manageUrl: string): Content {
  const intro = "Este e-mail já está cadastrado. Use o link abaixo para ver, mudar ou apagar seu cadastro.";
  const ignore = "Se não foi você que pediu, ignore: nada mudou.";
  const footer = manageFooter(manageUrl);
  return {
    subject: "Seu cadastro no Fui Chamado?",
    html: layout([paragraph(intro), button(manageUrl, "Gerenciar cadastro"), paragraph(ignore)], footer.html),
    text: [intro, manageUrl, ignore, footer.text].join("\n\n"),
  };
}

export function promotedEmail(manageUrl: string): Content {
  const intro = "Abriu uma vaga e seu cadastro saiu da nossa fila: a partir de agora você recebe os avisos de novas chamadas.";
  const notice = "Isto se refere só ao nosso serviço de avisos, não à lista de espera do Sisu. Chamadas publicadas antes de hoje não geram aviso: confira-as no site.";
  const footer = manageFooter(manageUrl);
  return {
    subject: "Seus avisos do Fui Chamado? estão ativos",
    html: layout([paragraph(intro), `<p><strong>${escape(notice)}</strong></p>`, button(manageUrl, "Gerenciar cadastro")], footer.html),
    text: [intro, notice, footer.text].join("\n\n"),
  };
}
