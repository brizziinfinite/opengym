import { useNavigate } from 'react-router-dom'
import { useStore } from '../store/useStore.js'

/* Política de privacidade (LGPD). Pública: abre sem login, porque quem chega pelo link do
   WhatsApp ainda não tem conta no app. Só em português — é um documento sob a lei brasileira.

   Os fatos técnicos (o que é guardado, por quanto tempo, para quem vai) vêm do código:
   prazos em api/db/pg.js (conversas 90 dias, eventos 2 anos), backups em docker-compose.yml
   (últimos 30 dias), exclusão em cascata em deleteUser (api/server.js), envio ao Gemini em
   api/wa/gemini.js e ao Coach em api/coach/payload.js. Mudou um desses? Mude aqui também.

   RASCUNHO: cada <Rev> marca um ponto jurídico que é palpite e precisa de revisão. Enquanto
   DRAFT for true as marcas aparecem para todo mundo, de propósito — ninguém publica sem ver.
   Depois da revisão: preencha CONTROLADOR, apague as <Rev> resolvidas e troque DRAFT para false. */
const DRAFT = true
const UPDATED = '17 de dezembro de 2026'
const CONTROLADOR = {
  nome: '[NOME COMPLETO OU RAZÃO SOCIAL]',
  doc: '[CPF/CNPJ]',
  email: '[e-mail de privacidade]'
}

function Rev({ children }) {
  if (!DRAFT) return null
  return (
    <span style={{ display: 'block', margin: '6px 0 10px', padding: '8px 10px', borderRadius: 10, fontSize: 13, lineHeight: 1.4,
      background: 'rgba(255, 204, 0, .14)', border: '1px solid rgba(255, 204, 0, .5)', color: 'var(--label)' }}>
      ⚠️ <b>Revisar:</b> {children}
    </span>
  )
}

const H = ({ children }) => <h2 style={{ fontSize: 19, fontWeight: 650, margin: '28px 0 8px', letterSpacing: '-.01em' }}>{children}</h2>
const P = ({ children }) => <p style={{ margin: '0 0 10px', lineHeight: 1.55 }}>{children}</p>
const L = ({ items }) => <ul style={{ margin: '0 0 10px', paddingLeft: 20, lineHeight: 1.55 }}>{items.map((x, i) => <li key={i} style={{ marginBottom: 4 }}>{x}</li>)}</ul>

export default function Privacy() {
  const nav = useNavigate()
  const authed = useStore(s => !!s.user || s.isGuest())
  return (
    <div className="narrow" lang="pt-BR" style={{ padding: '24px 20px 60px' }}>
      {authed && <button className="dim" style={{ background: 'none', border: 0, padding: 0, font: 'inherit', cursor: 'pointer', marginBottom: 14 }}
        onClick={() => nav('/settings')}>← Voltar</button>}
      <h1 style={{ fontSize: 30, fontWeight: 700, letterSpacing: '-.03em', margin: '0 0 6px' }}>Política de privacidade</h1>
      <div className="dim small" style={{ marginBottom: 18 }}>Levanta · atualizada em {UPDATED}</div>
      {DRAFT && <Rev>esta página é um primeiro rascunho, escrito sem revisão de advogado. Os quadros amarelos marcam os pontos que precisam de confirmação antes de publicar.</Rev>}

      <P>Esta página explica, em linguagem simples, quais dados o Levanta guarda sobre você, por que guarda, com quem compartilha e como você apaga tudo. Ela vale para o assistente no WhatsApp e para o app.</P>

      <H>Em resumo</H>
      <L items={[
        'Guardamos o mínimo para montar e acompanhar seu treino com segurança, incluindo algumas informações de saúde.',
        'Não vendemos seus dados e não usamos para publicidade.',
        <>Você pode apagar tudo a qualquer momento: no WhatsApp, escreva <b>APAGAR</b>.</>,
        <>Para parar de receber mensagens, escreva <b>PARAR</b>.</>
      ]} />

      <H>Quem cuida dos seus dados</H>
      <P>O controlador dos dados (quem decide como eles são tratados) é {CONTROLADOR.nome}, {CONTROLADOR.doc}. Para qualquer assunto de privacidade, fale pelo e-mail {CONTROLADOR.email} ou pelo próprio WhatsApp do Levanta.</P>
      <Rev>preencher nome e CPF/CNPJ do controlador e um e-mail de contato. Pessoa física ou empresa muda a responsabilidade. Agentes de pequeno porte podem ser dispensados de nomear encarregado (DPO) pela Resolução CD/ANPD nº 2/2022, mas precisam manter um canal de atendimento, e a dispensa pode não valer para tratamento de alto risco, o que pode incluir dados de saúde. Confirmar se é preciso nomear encarregado e publicar o nome aqui (LGPD art. 41).</Rev>

      <H>Quais dados guardamos e por quê</H>
      <L items={[
        <><b>Cadastro:</b> seu nome no WhatsApp e seu número de telefone. Servem para falar com você e identificar sua conta.</>,
        <><b>Dados de saúde (dado sensível):</b> respostas da triagem PAR-Q, condições e limitações que você informar (por exemplo, problemas de coração, pressão, articulações, gravidez), sintomas de alerta que você relatar durante o treino. Servem só para montar um plano seguro e pausar o plano quando há risco.</>,
        <><b>Corpo e objetivo:</b> idade, sexo, altura, peso, objetivo, nível de experiência. Servem para ajustar volume e carga.</>,
        <><b>Treinos:</b> plano, dias e horário, treinos feitos, cargas, repetições, esforço percebido e testes mensais. Servem para os lembretes, a progressão de carga e os resumos semanais e mensais.</>,
        <><b>Fotos dos aparelhos:</b> quando você manda fotos da academia, elas são reduzidas, perdem os metadados (como localização) e são usadas só para identificar os aparelhos. Não guardamos as fotos depois dessa análise.</>,
        <><b>Mensagens:</b> o texto das conversas com o assistente, para entender suas respostas e resolver problemas.</>,
        <><b>No app:</b> as chaves de acesso (passkeys) do seu aparelho e, se você ativar, a inscrição para notificações.</>
      ]} />
      <Rev>confirmar a base legal. Para dados de saúde, o rascunho usa o consentimento específico e destacado (LGPD art. 11, I), registrado quando você responde "1" na mensagem de abertura. Para os demais dados, a execução do serviço que você pediu (art. 7º, V). Avaliar se a mensagem de abertura cumpre o requisito de consentimento "específico e destacado" para dados sensíveis, ou se precisa de uma pergunta separada só para saúde.</Rev>
      <Rev>o Levanta é só para maiores de 18 anos (o cadastro recusa idades menores). Confirmar se basta essa trava ou se é preciso algo mais (LGPD art. 14).</Rev>

      <H>O que não fazemos</H>
      <L items={[
        'Não vendemos nem alugamos seus dados.',
        'Não usamos seus dados para publicidade nem para perfis de marketing.',
        'Não compartilhamos seus dados de saúde com academias, planos de saúde ou empregadores.',
        'O Levanta não substitui médico nem profissional de educação física. Os planos são orientações gerais.'
      ]} />

      <H>Com quem compartilhamos</H>
      <P>Só com os serviços necessários para o Levanta funcionar, e só o que cada um precisa:</P>
      <L items={[
        <><b>WhatsApp (Meta):</b> as mensagens passam pela rede do WhatsApp, como qualquer conversa.</>,
        <><b>Evolution API:</b> sistema que conecta o Levanta ao WhatsApp. Recebe e envia as mensagens.</>,
        <><b>Google (Gemini):</b> recebe as fotos dos aparelhos e os textos em que você descreve um treino (por exemplo, "supino 3x10 com 40"), para entender o que foi feito. Não enviamos seu nome nem seu telefone junto.</>,
        <><b>Coach com IA (só se você ativar no app):</b> o histórico de treinos é enviado ao provedor de IA configurado (Anthropic ou OpenAI) com um identificador anônimo no lugar do seu nome. Você vê e aceita a lista de dados antes de ativar.</>,
        <><b>Hospedagem:</b> os dados ficam em um servidor contratado pelo controlador.</>
      ]} />
      <Rev>listar os fornecedores reais e onde ficam os servidores (hospedagem, Evolution API própria ou contratada). Google, Anthropic, OpenAI e Meta processam dados fora do Brasil, o que é transferência internacional (LGPD art. 33). Desde 23/08/2025 a Resolução CD/ANPD nº 19/2024 exige as cláusulas-padrão contratuais da ANPD ou outro mecanismo válido. Verificar o que os termos de cada fornecedor cobrem. Conferir também se a chave do Gemini em uso é de plano pago: nos planos gratuitos o Google pode usar o conteúdo para melhorar os produtos, o que contradiria esta página.</Rev>
      <Rev>a Evolution API usa o WhatsApp de forma não oficial. Avaliar o risco (termos do WhatsApp) e mencionar aqui, se for o caso, até a migração para a API oficial.</Rev>

      <H>Por quanto tempo guardamos</H>
      <L items={[
        'Cadastro, plano e histórico de treinos: enquanto sua conta existir.',
        'Texto das conversas no WhatsApp: 90 dias, depois é apagado automaticamente.',
        'Registros de eventos (por exemplo, treino feito, alerta de saúde): até 2 anos.',
        'Registro do seu consentimento: enquanto a conta existir.',
        'Cópias de segurança (backups): os últimos 30 dias. Depois de apagar sua conta, seus dados podem continuar nessas cópias por até 30 dias, até que elas sejam substituídas.'
      ]} />
      <Rev>definir o que acontece com contas inativas (hoje não há prazo: o assistente só fica em silêncio após 14 dias sem resposta). Confirmar se é preciso guardar o registro de consentimento por algum tempo depois da exclusão, para comprovação (hoje ele é apagado junto com a conta). Confirmar se os backups são copiados para outro lugar com prazo diferente.</Rev>

      <H>Seus direitos</H>
      <P>Pela LGPD (art. 18), você pode a qualquer momento:</P>
      <L items={[
        'saber se tratamos seus dados e ter acesso a eles;',
        'corrigir dados errados ou desatualizados (no WhatsApp, REFAZER refaz o cadastro);',
        'pedir a anonimização, o bloqueio ou a eliminação de dados desnecessários;',
        'receber seus dados em formato que permita levá-los a outro serviço;',
        'saber com quem compartilhamos seus dados;',
        'retirar o consentimento, o que interrompe o uso dos dados de saúde;',
        'reclamar à Autoridade Nacional de Proteção de Dados (ANPD), em gov.br/anpd.'
      ]} />
      <P>Para pedir qualquer um desses, escreva para {CONTROLADOR.email} ou mande uma mensagem no WhatsApp do Levanta.</P>
      <Rev>definir o prazo de resposta (a LGPD prevê 15 dias para a declaração completa de acesso, art. 19, II) e como será feita a cópia dos dados, já que hoje não há exportação automática para quem usa só o WhatsApp.</Rev>

      <H>Como apagar tudo</H>
      <P>No WhatsApp, escreva <b>APAGAR</b> e confirme com <b>1</b>. Seu cadastro, dados de saúde, plano, histórico, mensagens e registros são apagados na hora e não podem ser recuperados. Só as cópias de segurança podem guardar seus dados por até 30 dias, como explicado acima.</P>
      <P>Se quiser só parar as mensagens sem apagar nada, escreva <b>PARAR</b>. Para voltar, escreva <b>VOLTAR</b>.</P>

      <H>Segurança</H>
      <P>Usamos conexão criptografada (HTTPS), login sem senha por passkey no app, acesso restrito ao servidor e backups diários. Nenhum sistema é 100% seguro: se acontecer um incidente que possa trazer risco a você, avisaremos você e a ANPD.</P>
      <Rev>confirmar as medidas reais do servidor (criptografia do disco e dos backups, quem tem acesso) e o processo de aviso de incidente (Resolução CD/ANPD nº 15/2024, prazo de 3 dias úteis).</Rev>

      <H>Mudanças nesta política</H>
      <P>Se esta política mudar de forma importante, avisaremos pelo WhatsApp antes de a mudança valer. A data no topo mostra a última atualização.</P>
    </div>
  )
}
