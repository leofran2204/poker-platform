# Raio-X da Zero Tilt Academy

**Medições de 26/11/2026 · correções verificadas em 27/11 · caderno retestado em 29/11 · pausa da aula verificada em 30/11 · versão 0.5 · relatório parcial**

> **Snapshot, não vigente.** O pedido original era um exame completo da plataforma (21 áreas, 87 itens). Só a Academy foi examinada, por sessões do Claude e do Codex. A pasta de trabalho `artifacts/raio-x/` foi apagada em 30/11. Este relatório e a lista do [anexo](#anexo--o-que-o-exame-não-viu-lista-de-partida) foram guardados aqui. O que segue aberto está no [DASHBOARD](../DASHBOARD.md), não aqui.
>
> **Situação dos 11 achados em 30/11:**
> - Corrigidos e publicados em 29/11 (`1254487b`): F-001, F-002, F-003 e F-009.
> - Corrigidos localmente em 30/11, sem commit: F-004 (a pergunta pausa o vídeo e não apaga o trecho), F-006 (68 questões), F-008 (a consulta pública não mostra mais a nota) e F-011 (a chave PIX saiu dos arquivos versionados e fica só no `.env` do servidor). A chave antiga continua no histórico público do git.
> - Abertos no DASHBOARD: F-005 (medir aprendizagem), F-007 (ensaio de restauração) e F-010 (alertas de pacotes).
>
> Os links para o CSV, para a checklist, para os PDFs e para os scripts citados abaixo deixaram de existir com a limpeza.

Em 26/11, o segundo aluno conseguia ler o caderno do primeiro em um computador compartilhado, e o aviso de revogação do certificado desaparecia na impressão. Em 27/11, as duas correções passaram pelos ensaios locais. Também foram verificados o link de entrada na aula, o aviso da pergunta e o contraste dos textos do certificado. [Resultados e PDFs da verificação](#verificação-local-após-as-correções)

### O que a auditoria mediu

| Medida | Resultado local | O que o resultado sustenta |
|---|---|---|
| Testes da Academy | 25 aprovados em três arquivos. A checagem de tipos passou. | Os comportamentos cobertos pelos testes funcionavam na revisão examinada. |
| Páginas verificadas | Catálogo, aula e certificado, em 390 e 1280 px | O erro de impressão e os mesmos avisos automáticos de acessibilidade apareceram nas duas larguras. |
| Vídeos e legendas | 30 MP4, 30 VTT e 2.144 trechos reconhecidos pelo verificador | Os trechos lidos têm início em ordem, duração positiva e texto. Sincronia com a fala e qualidade da transcrição exigem escuta. |
| Conteúdo | 10 módulos, 28 aulas, 68 questões de quiz. A prova tem 77 itens únicos associados a 25 aulas. | O catálogo permite conferir a cobertura editorial. A aprendizagem dos alunos exige outra medição. |

**Nota global indeterminada.** A checklist tem 87 itens, dos quais 67 ficaram sem verificação. A amostra pública usou respostas simuladas da API. Atribuir uma média geral esconderia essas lacunas. As prioridades acima refletem as consequências observadas para quem estuda.

### Ambiente e percurso

A sessão de origem mediu o código em `f17e3d7d4d0cc53b84f2fb249c82d7eb46702432`, em Windows. A retomada pelo Codex (GPT-6) encontrou `59bfab26dd9b6f3593673e12691935c7ba26f682`. Entre essas revisões mudaram, entre outros arquivos, o Dockerfile do frontend, os fluxos de CI e a documentação de qualidade. Os arquivos da aplicação que controlam o caderno e o certificado permaneciam iguais. As medições de testes, navegador e dependências abaixo pertencem à revisão de origem. O ambiente declarado pelo projeto é demo/staging.

```mermaid
flowchart LR
    A[Navegador do aluno] --> B[Caddy]
    B --> C[Interface React e mídia]
    B --> D[API Axum]
    D --> E[PostgreSQL]
    A --> F[Caderno no armazenamento do navegador]
```

No inventário local, a API tem 48 arquivos Rust e 28.349 linhas em suas fontes. O motor tem 42 e 42.101, e o frontend tem 113 arquivos TypeScript/TSX e 18.642 linhas. A contagem inclui testes contidos nessas pastas. Há 71 migrations SQL e três arquivos de workflow. O navegador guarda o caderno localmente, enquanto o servidor registra informações de progresso, prova e certificado. Essa diferença explica por que sair da conta pode encerrar a sessão e ainda deixar anotações no equipamento.

### Achados, consequências e critérios de aceite

As gravidades e os riscos são julgamentos da auditoria. Os critérios de aceite descrevem o que observar depois de uma correção. Cada linha do CSV de rastreabilidade representa um vínculo entre um achado e uma evidência.

#### F-001 · Certificado revogado perde o aviso na impressão

Medição · gravidade alta · confiança alta · E-003, E-013.

**K-001** · Documento apresentado com aparência de válido. **M-001** · O aviso desapareceu nas duas larguras testadas. **Aceite de R-001** · Nas duas larguras, toda impressão de certificado revogado indica o estado e a data. O certificado válido conserva seu estado correto.

#### F-002 · Trocar de aluno no mesmo perfil preserva a leitura do caderno anterior

Medição · gravidade alta · confiança alta · E-004.

**K-002** · Outra pessoa lê anotações livres em dispositivo compartilhado. **M-002** · Um marcador sintético do primeiro perfil continuou legível no segundo. **Aceite de R-002** · Zero notas de outra conta visíveis ao alternar contas, sair e entrar ou recarregar. Conferir também uma instalação anterior à mudança.

#### F-003 · O aviso de 11 px tem contraste de 3,84 para 1

Medição · gravidade média · confiança alta · E-005, E-015.

**K-003** · Aluno pode deixar de ler a consequência do prazo. **M-003** · Contraste calculado de 3,8411 para 1 no aviso de 11 px. **Aceite de R-003** · Contraste mínimo de 4,5 para 1 para o texto normal nas cores efetivamente renderizadas.

#### F-004 · Após expiração, a aula desconta o trecho e o quiz continua dependente do vídeo

Fato · gravidade média · confiança alta · E-005, E-014, E-015.

**K-004** · Aluno que precisa de mais tempo pode repetir conteúdo ou interromper a aula. **M-004** · O aviso descreve 60 s. O componente encerra a resposta ao esgotar o tempo enviado pela API. **Aceite de R-003** · O aluno consegue concluir a atividade com mais tempo ou por uma alternativa acessível que preserve seu progresso.

A interface dá 60 segundos para responder. A API reserva cinco segundos adicionais para a chegada de uma resposta enviada no fim do prazo. O quiz exige 90% do vídeo e as perguntas concluídas quando a aula ainda aguarda aprovação. Quem já passou na aula pode abrir a revisão. `API-Axum/src/handlers/course_watch.rs:32`, `:421` e `API-Axum/src/handlers/course.rs:160` e `:178`.

#### F-005 · Os registros consultados permitem contar conclusões, mas não reconstruir cada resposta nem o ponto exato de abandono

Fato · gravidade média · confiança alta · E-008.

**K-005** · Decisões pedagógicas apoiadas numa medida inadequada. **M-005** · O estado persistido registra conclusão e nota agregada. Não há medida de aprendizagem posterior nesta amostra. **Aceite de R-004** · Em um conjunto sintético, a contagem calculada coincide com o resultado conhecido, inclusive quando um aluno repete uma tentativa.

#### F-006 · O catálogo tem três questões de quiz a mais que a contagem no documento

Medição · gravidade baixa · confiança alta · E-002, E-007.

**K-006** · Equipe usa contagens divergentes ao revisar o curso. **M-006** · 68 questões no catálogo e 65 declaradas no texto. **Aceite de R-005** · Diferença de zero entre os dois totais após mudar o catálogo.

#### F-007 · Os documentos consultados comprovam backups, com tempo de recuperação do progresso desconhecido

Inferência · gravidade média · confiança média · E-009.

**K-007** · A recuperação de uma aula pode ultrapassar o prazo tolerado. **M-007** · O registro histórico confirma cópias. O tempo de recuperação do progresso é desconhecido. **Aceite de R-006** · O ensaio registra tempo e perda observada e compara ambos aos limites definidos pelo responsável.

#### F-008 · A consulta pública mostra nome, nota, origem do nome e estado do certificado

Fato · gravidade média · confiança alta · E-003, E-012.

**K-008** · O aluno pode compartilhar mais informações do que espera. **M-008** · A verificação pública apresenta nome, origem do nome, nota e situação. **Aceite de R-001** · O conjunto de campos público coincide com o conjunto aprovado e com o aviso de compartilhamento.

#### F-009 · Axe sinalizou um link na aula e três textos no certificado, em ambas as larguras

Medição · gravidade média · confiança alta · E-006, E-013, E-015.

**K-009** · Parte da informação ou da navegação é difícil de perceber. **M-009** · Por largura, um link sinalizado na aula e três textos no certificado. **Aceite de R-003** · Zero ocorrências das duas regras nos elementos apontados, nas duas larguras, e leitura manual dos elementos corrigidos.

#### F-010 · A consulta npm retornou sete alertas moderados na árvore completa do frontend

Medição · gravidade média · confiança alta · E-010, E-011, E-016.

**K-010** · Dependências com alertas continuam sem triagem de alcance. **M-010** · Sete alertas moderados na árvore completa na consulta de 26/11. **Aceite de R-007** · Todos os alertas da nova consulta têm classificação, responsável e decisão registrada.

#### F-011 · A documentação versionada contém um identificador operacional vinculado ao recebedor

Fato · gravidade média · confiança alta · E-001, E-017.

**K-011** · Um dado usado na operação é redistribuído com material público. **M-011** · O arquivo público rastreado inclui um identificador operacional. **Aceite de R-008** · Zero ocorrências do valor operacional no documento público e nos exemplos gerados durante a verificação.

### Backlog de correções

As horas são estimativas de participação do responsável, sujeitas a revisão. Não representam esforço total de desenvolvimento. As mudanças abaixo são propostas da auditoria.

| Ação | Trabalho de implementação e verificação | Participação do responsável | Estimativa |
|---|---|---|---|
| R-001 · Manter a situação do certificado visível na tela e no documento impresso | Colocar a situação e a data no próprio certificado. Rever com o responsável quais dados pessoais a verificação pública precisa exibir e explicar esses campos ao aluno antes do compartilhamento. | Revisar as provas de impressão e aprovar os campos públicos. | 1–2 h |
| R-002 · Separar o caderno por conta | Vincular a leitura e a gravação ao aluno autenticado. Para notas antigas sem dono identificável, definir uma recuperação explícita que preserve a privacidade em equipamentos compartilhados. | Decidir o tratamento das notas antigas e revisar o teste de troca de conta. | 1–2 h |
| R-003 · Tornar os avisos, links e prazos acessíveis | Aumentar o contraste do aviso e dos três textos sinalizados, distinguir visualmente o link da aula e oferecer tempo ajustável ou uma alternativa equivalente na atividade. Ensaiar também com teclado e leitor de tela. | Validar a leitura, o tempo para responder e a conclusão da aula com a alternativa. | 2–4 h |
| R-004 · Definir o que a Academy quer medir | Escolher uma pergunta pedagógica, definir numerador, denominador e janela antes de coletar dados. Usar um conjunto sintético para conferir a contagem e limitar os campos coletados. | Escolher um indicador e aprovar a necessidade e a retenção dos campos. | 1–2 h |
| R-005 · Gerar a contagem de questões a partir do catálogo | Atualizar o documento pelo catálogo editorial e testar a concordância quando a grade mudar. | Revisar a contagem na próxima atualização editorial. | Até 1 h |
| R-006 · Medir a recuperação do progresso | Em um ambiente de teste isolado, restaurar uma cópia com dados fictícios e conferir aula concluída, tentativa de prova e estado do certificado. Registrar tempo e perda de progresso observada. | Definir prazos toleráveis e conferir o resultado do ensaio. | 2–4 h |
| R-007 · Triar os alertas de dependências do frontend | Distinguir ferramenta de desenvolvimento de dependência entregue ao navegador. Registrar a decisão por alerta e verificar a atualização com build e testes. | Revisar a classificação e a decisão de atualizar ou aceitar o risco. | 1–2 h |
| R-008 · Minimizar dados operacionais na documentação pública | Substituir o identificador nos exemplos por um valor fictício, ajustar a fonte geradora e adicionar uma verificação que sinalize reaparições sem imprimir o dado. | Definir a fonte de acesso restrito e revisar a versão pública gerada. | Até 1 h |

A primeira rodada reúne R-002, R-001 e R-003. Começar com as decisões sobre notas antigas e campos públicos evita perda de anotações e retrabalho no certificado. Na rodada seguinte, a equipe pode conferir o catálogo e as dependências, revisar os exemplos públicos e ensaiar a restauração. A instrumentação pedagógica depende de uma pergunta definida pelo responsável e de uma política de retenção.

### Cobertura e limites

| Dimensão | Estado do exame | Evidência disponível ou lacuna |
|---|---|---|
| D01 · Arquitetura e código | Incompleta · verificação parcial | Inventário local das três bases e das interfaces da Academy (E-002, E-014). |
| D02 · Motor de jogo e integridade | Incompleta | Sem cobertura no recorte educacional. |
| D03 · Dinheiro, carteira e ledger | Incompleta | Sem cobertura no recorte educacional. |
| D04 · Segurança da aplicação | Incompleta · verificação parcial | Estudadas as fronteiras entre contas e a divulgação dos dados do certificado (E-004, E-012). |
| D05 · Infraestrutura e dependências | Incompleta · verificação parcial | Há registros de cópias, CI e consulta de dependências na revisão de origem (E-009, E-010, E-016). |
| D06 · Desempenho e escala | Incompleta | O ensaio local não mediu latência de rede, capacidade ou reprodução contínua de vídeo. |
| D07 · Confiabilidade e observabilidade | Incompleta · verificação parcial | As sondas e as cópias estão documentadas. Falta medir uma restauração educacional (E-009). |
| D08 · Testes, CI e qualidade | Incompleta · verificação parcial | 25 testes passaram. A interface pública foi exercitada com dados fictícios (E-010, E-011, E-013). |
| D09 · Jogabilidade e experiência | Incompleta | As três páginas examinadas pertencem ao curso. |
| D10 · Acessibilidade e linguagem | Incompleta · verificação parcial | Há legendas e navegação por teclado examinada parcialmente. Persistem falhas de contraste e de identificação de link (E-005, E-006, E-013, E-015). |
| D11 · Academy | Incompleta · verificação parcial | Catálogo, caderno, prova e certificado examinados. Fluxo autenticado de ponta a ponta e retenção da aprendizagem aguardam medição (E-003, E-004, E-007, E-008, E-014). |
| D12 · Operação e custos | Incompleta | Custo por aula e esforço real de revisão não foram medidos. |
| D13 · Produto e diferenciação | Incompleta | A investigação local não incluiu um estudo com usuários. |
| D14 · Modelo financeiro | Incompleta | Fora do recorte educacional. |
| D15 · Marketing, aquisição e retenção | Incompleta | Fora do recorte educacional. |
| D16 · Programa de agentes | Incompleta | Fora do recorte educacional. |
| D17 · Processo de engenharia e governança | Incompleta · verificação parcial | Há donos documentais e verificações automáticas. Proteção dos branches não conferida (E-001, E-010). |
| D18 · Meios de pagamento | Incompleta | Fora do recorte educacional. |
| D19 · Liquidez e ecologia | Incompleta | Fora do recorte educacional. |
| D20 · Concorrência | Incompleta | Fora do recorte educacional. |
| D21 · Relacionamento, suporte e dados | Incompleta · verificação parcial | Indicadores de conclusão e formulário examinados documentalmente. Falta medir atendimento e resultados pedagógicos (E-008 e item K07 da checklist). |

| Bloco da checklist | OK | Parcial | Falha | Não verificado | Não se aplica |
|---|---:|---:|---:|---:|---:|
| A | 0 | 0 | 0 | 10 | 0 |
| B | 0 | 0 | 0 | 4 | 0 |
| C | 0 | 0 | 0 | 5 | 0 |
| D | 0 | 0 | 0 | 6 | 0 |
| E | 0 | 2 | 0 | 3 | 0 |
| F | 0 | 3 | 0 | 7 | 0 |
| G | 0 | 5 | 0 | 2 | 0 |
| H | 0 | 6 | 1 | 1 | 1 |
| I | 0 | 0 | 0 | 18 | 0 |
| J | 0 | 0 | 0 | 4 | 0 |
| K | 0 | 2 | 0 | 7 | 0 |
| **Total** | **0** | **18** | **1** | **67** | **1** |

O status de cada linha se aplica a todos os seus subitens. A ausência de linhas inteiras com status OK é compatível com a presença de testes individuais aprovados. As justificativas estão na checklist de domínio.

### Registro de evidências

As referências de linha abaixo apontam para a revisão de origem. Os resultados recuperados da primeira sessão estão registrados como medições históricas.

- **E-001** · Contrato e ambiente. `AGENTS.md:9`, `AGENTS.md:71`, `AGENTS.md:75`, `Documentacao/STATUS_OPERACIONAL.md:5` e `Documentacao/DASHBOARD.md:7`. O status se declara demo/staging. Essa descrição delimita o ambiente documentado.
- **E-002** · Inventário por extensão. `medir-academy.mjs` usa `git ls-files -z` e conta linhas físicas, inclusive testes. `git ls-files -- 'API-Axum/migrations/*.sql'` devolveu 71 caminhos. `git ls-files -- '.github/workflows/*.yml'` devolveu três. `Frontend-Web/src/App.tsx:95` e `API-Axum/src/lib.rs:296` situam as interfaces.
- **E-003** · Estado do certificado. `Frontend-Web/src/pages/CertificateVerifyPage.tsx:70` mostra o aviso de revogação no contêiner superior. A linha 84 inicia o artigo para todo certificado encontrado. `Frontend-Web/src/index.css:2188` define a área imprimível, e a linha 2209 oculta o aviso.
- **E-004** · Persistência do caderno. `Frontend-Web/src/lib/academy.ts:47`, `:63` e `:67` usam a mesma chave para ler e gravar até 50 registros. `Frontend-Web/src/lib/auth.ts:34` limpa os marcadores de sessão. `Frontend-Web/src/pages/TrainingPage.tsx:41` e `:78` usam o caderno na interface. A sessão anterior confirmou o efeito em armazenamento simulado com dois perfis fictícios.
- **E-005** · Pergunta durante o vídeo. `Frontend-Web/src/components/CourseSurpriseCheck.tsx:23`, `:40`, `:46`, `:66` e `Frontend-Web/src/index.css:30` + `:36` identificam relógio, aviso, tipografia e cores. `Frontend-Web/src/lib/useLessonWatch.ts:33` e `API-Axum/src/handlers/course_watch.rs:406` mostram o retorno no tempo e a desmarcação do trecho. `medir-academy.mjs` calcula a luminância relativa a partir das cores do tema.
- **E-006** · Mídia e navegação. `Frontend-Web/src/components/CourseVideoPlayer.tsx:64`, `:78`, `:102`, `:119`, `Frontend-Web/index.html:2` e `Frontend-Web/src/components/Layout.tsx:170`. Conferência dos pares de mídia e tempos via `medir-academy.mjs`. O teste de catálogo verifica presença de arquivos e de transcrição em `Frontend-Web/src/lib/courseAudit.test.ts:119`.
- **E-007** · Catálogos e documentação. `Frontend-Web/src/data/courseContent.json`, `Frontend-Web/src/data/courseTraining.json`, `API-Axum/data/course_exam_bank.json` e `Documentacao/CURSO_ESTRATEGIA_POKER.md:16`. `medir-academy.mjs` lê o JSON e conta os elementos, inclusive IDs distintos da prova. `Documentacao/CURSO_ESTRATEGIA_POKER.md:139` declara o propósito do certificado.
- **E-008** · Progresso e prova. `API-Axum/migrations/054_course_progress.sql:4`, `068_course_attention.sql:10`, `069_course_certificate.sql:9`, `API-Axum/src/handlers/course.rs:201`, `course_watch.rs:212`, `course_exam.rs:635`. Os esquemas distinguem tentativas, melhor nota, posição e conclusão. O exame registra os IDs sorteados e a nota agregada.
- **E-009** · Disponibilidade e recuperação. `API-Axum/src/lib.rs:778` verifica Postgres e Redis configurado. `Infraestrutura-Docker/docker-compose.yml:22`, `:40`, `:104` e `:144` declaram quatro sondas. `Documentacao/DEVELOPMENT_LOG.md:1652` registra conferência de cópias anteriores, `Documentacao/QUALITY.md:189` registra listagem de um dump e `Infraestrutura-Docker/DEPLOYMENT_VALIDATION.md:76` explica perda posterior ao dump. São registros históricos.
- **E-010** · CI. `.github/workflows/supply-chain.yml:224`, `:234`, `:250`, `:264`, `.github/workflows/rust-ci.yml:300`, `:315`, `.github/dependabot.yml:3`, `scripts/vps-release-attested.sh:71`. `medir-academy.mjs` conta os campos uses com referência explícita nos três workflows. Não inclui imagens e pacotes transitivos nessa contagem.
- **E-011** · Verificações locais. Node v22.23.2, TypeScript 5.9.3 e Vitest 5.1.0. TypeScript retornou 0. As três suítes educacionais passaram com 25 testes em 6,79 s. O TypeScript verifica src com a exclusão de testes definida em `Frontend-Web/tsconfig.json`.
- **E-012** · Divulgação no certificado. `API-Axum/src/handlers/course_exam.rs:264` e `:701`, `Frontend-Web/src/pages/CertificateVerifyPage.tsx:84` e `:102`, `Frontend-Web/src/pages/CertificatePage.tsx:377`. O aviso sobre compartilhamento aparece na área do certificado emitido. Não se consultaram titulares.
- **E-013** · Verificação no navegador. `validar-interface.mjs`, Chrome Headless 157.0.8080.0 e axe-core 4.13.0. Três páginas, duas larguras, build Vite do código lido em memória, respostas da API simuladas. Inclui teste de mídia print e primeira tecla Tab. Seis execuções concluem sem rolagem horizontal do documento nessas dimensões.
- **E-014** · Entrega de aulas. `Infraestrutura-Docker/Caddyfile:73`, `API-Axum/src/lib.rs:296`, `:304`, `:311`, `:318`, `:325`, `:332`, `:339`, `:346`, `:354`, `Frontend-Web/src/pages/LessonPage.tsx:15`, `:69`, `:87`. A proteção de mídia está configurada na borda e a API decide correção e liberação. Confirmação com sessão conectada e Caddy real permanece pendente.
- **E-015** · Referências W3C consultadas em 26/11/2026. Para texto normal, o limiar AA é 4,5 para 1. Tempo ajustável, comandos por teclado e legendas sincronizadas têm critérios próprios. [Contraste](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html) · [Tempo](https://www.w3.org/WAI/WCAG22/Understanding/timing-adjustable.html) · [Teclado](https://www.w3.org/WAI/WCAG22/Understanding/keyboard.html) · [Legendas](https://www.w3.org/WAI/WCAG22/Understanding/captions-prerecorded.html)
- **E-016** · Auditoria do lockfile do frontend. `npm audit --json --cache ../artifacts/raio-x/cache-npm --logs-max=0 --fetch-retries=0` com npm 10.9.8 do Node empacotado. Resultado do registro em 26/11/2026, sete moderados, zero baixos, altos e críticos, código 1. O escopo inclui dependências de desenvolvimento. A contagem é a do npm e pode incluir dependências que herdam alertas.
- **E-017** · Minimização de dados. A sessão anterior conferiu o rastreamento de `Documentacao/STATUS_OPERACIONAL.md` e identificou um dado operacional na linha 60 da revisão examinada. O relatório registra apenas o tipo de exposição.

#### Saída preservada da sessão de 26/11

Na consolidação, foi possível reler a saída original do ensaio local em Chrome Headless 157.0.8080.0 com axe-core 4.13.0. As contagens abaixo se repetiram em 390 e 1280 px. Uma verificação automática inconclusiva exige inspeção manual.

| Página | Regra apontada pelo axe | Elementos apontados por largura | Verificações inconclusivas por largura |
|---|---|---:|---:|
| Catálogo do curso | Nenhuma | 0 | 2 |
| Aula de amostra | Link dentro de um bloco de texto | 1 | 2 |
| Certificado fictício | Contraste do texto | 3 | 1 |

No ensaio de impressão, as duas larguras mantiveram o artigo visível e o aviso passou de visível na tela para oculto em mídia de impressão. A saída separada da consulta de dependências registrou sete alertas moderados, zero altos e zero críticos em 26/11. Estes registros identificam o que foi medido naquela data. O arquivo PDF e a situação atual das dependências exigem verificações próprias.

### Revisão independente da Academy em 27/11/2026

Um revisor de QA examinou os 11 achados em uma sessão nova, a partir do relatório e do repositório. O sorteio reproduzível usou o SHA-256 da revisão de origem, do separador `|` e de cada identificador. A amostra incluiu 15 das 17 evidências e cinco dimensões. A revisão abrange o código local em `59bfab26`.

| Evidências sorteadas | Como foram verificadas |
|---|---|
| E-002, E-005, E-007, E-011 | Recontagem do inventário, cálculo de contraste, contagem do catálogo e execução das suítes e da checagem TypeScript. |
| E-001, E-003, E-004, E-008, E-009, E-012, E-014, E-017 | Leitura do contrato, do código, dos esquemas, da documentação e do índice de arquivos rastreados. Para caderno e impressão, a confirmação independente foi estática. |
| E-010 | Inspeção dos workflows e recontagem das 60 referências explícitas de ações fixadas por SHA na revisão de origem. |
| E-013 | Novo ensaio de acessibilidade com dados fictícios nas três páginas e nas duas larguras. A impressão permanece uma medição da sessão original. |
| E-015 | Conferência do limiar usado pelo validador para o contraste. A revisão independente usou as referências externas já citadas no relatório. |

Além do sorteio, o revisor recontou os 30 pares de mídia e os 2.144 trechos de legenda de E-006. A matriz contém 22 vínculos distintos e a checklist soma 87 itens. Os novos testes funcionais aprovaram 25 de 25 casos em três arquivos, em 2,12 s, com Node 26.13.1 e Vitest 5.1.0. A checagem com TypeScript 5.9.3 também passou.

| Achados | Resultado da revisão independente |
|---|---|
| F-001 e F-002 | A leitura do código sustenta a ocultação do aviso na impressão e o compartilhamento do caderno entre contas no mesmo perfil de navegador. Os ensaios correspondentes continuam documentados como históricos. A revisão não examinou registros de alunos reais. |
| F-003 e F-004 | Recalculado o contraste de 3,8411 para 1. Confirmados o cronômetro da aula e o efeito no progresso após expiração. O texto agora esclarece a margem de rede que o servidor concede. |
| F-005 e F-006 | Os limites de reconstrução das respostas aplicam-se aos esquemas consultados. A contagem independente confirmou 68 questões no catálogo e 65 no documento. |
| F-007 | Os registros documentam a existência de cópias. O tempo para restaurar o progresso e a integridade dos dados restaurados seguem sem medição. |
| F-008 | Confirmados no código os campos que a consulta do certificado expõe a quem possui o código de verificação. |
| F-009 | O novo ensaio repetiu o alerta do link de entrada na aula e os três alertas de contraste no certificado em 390 e 1280 px, usando certificado fictício válido. Ver `Frontend-Web/src/pages/LessonPage.tsx:182` e `Frontend-Web/src/pages/CertificateVerifyPage.tsx:99`. |
| F-010 | A consulta de dependências continua datada de 26/11. A consolidação conferiu a saída histórica apresentada acima. A revisão independente não obteve uma nova contagem de alertas. |
| F-011 | Confirmada a presença do identificador em arquivo rastreado localmente. A disponibilidade remota do dado não foi testada. |

As dimensões sorteadas foram D01, D03, D09, D16 e D20. Nenhuma delas recebeu nota. O revisor confirmou o inventário parcial de D01 e apontou que o protocolo exige classificar como incompleta toda dimensão cujo dossiê esteja pendente. A tabela de cobertura passou a explicitar essa distinção. As outras quatro já estavam classificadas como incompletas.

**Decisão para a primeira correção.** Para o caderno, a proposta é manter as anotações novas isoladas por conta e preservar as antigas sem atribuição automática. A forma de recuperação de registros antigos sem dono verificável depende de uma decisão do responsável. Para o certificado, a verificação após a mudança precisa incluir um PDF exportado e confirmar que exemplares válidos e revogados mostram o estado correto.

### Verificações previstas antes dos ensaios de 27/11

As três decisões pendentes do responsável são o destino das anotações antigas em dispositivos compartilhados, os campos que precisam constar na consulta pública do certificado e o tratamento pedagógico do tempo de resposta. Após as correções, conferir os estados válido e revogado em tela e em PDF, a troca de conta com dados fictícios e o percurso da aula por teclado e com leitor de tela. O ensaio de impressão até aqui usou emulação da mídia de impressão do Chrome. A inspeção de um PDF exportado segue pendente.

**Histórico.** Em 26/11/2026, a primeira sessão completou o inventário, as medições locais e a checklist. Em 27/11, a versão 0.1 consolidou o diagnóstico. A versão 0.2 incorporou a revisão independente da Academy. Os ensaios pós-correção e o restante da auditoria da plataforma seguem pendentes.

## Verificação local após as correções

Em 27/11/2026, o frontend local baseado em `59bfab26` foi testado em Chrome headless 157, com respostas de API e contas fictícias. O ensaio e suas asserções estão em validar-interface.mjs.

| Área | Resultado observado |
|---|---|
| Caderno (F-002) | Duas contas com o mesmo nome de exibição receberam cadernos distintos pelo ID confirmado pela API. Sair ou trocar de conta em outra aba limpou o rascunho e a lista da mesa aberta. Cada conta recuperou a própria nota. O teste incluiu recarga, visitante, registros antigos preservados e uma falha de perfil HTTP 503 seguida de nova tentativa com o rascunho intacto. |
| Certificado (F-001) | Cada um dos quatro PDFs tem uma página. O exemplar válido declara a validade. O revogado traz a data de revogação sob o título. O texto foi extraído com pypdf e as páginas renderizadas com Poppler foram conferidas visualmente. |
| Aula e certificado | O link de entrada está sublinhado. O primeiro Tab alcança “Pular para o conteúdo” e Enter transfere o foco ao conteúdo principal. O axe 4.13 encontrou zero violações nas oito combinações de página, estado e largura verificadas, com uma ou duas verificações automáticas inconclusivas por combinação. No aviso da pergunta (F-003), mediu 9,02 para 1 em texto de 14 px. |
| Frontend | Os 163 testes em 22 arquivos passaram, assim como TypeScript, ESLint, o build do Vite e `git diff --check`. O QA independente examinou o código, apontou a recuperação após falha de perfil e aprovou a correção local após o ajuste. |

| Largura do navegador na exportação | Exemplar válido | Exemplar revogado |
|---|---|---|
| 390 px | PDF válido | PDF revogado |
| 1280 px | PDF válido | PDF revogado |

Os registros antigos continuam no dispositivo porque não identificam seu autor. Em 27/11, a recuperação desses registros, o tempo de resposta e os campos da consulta pública aguardavam decisão. A verificação de 30/11 encerrou a pendência do tempo de resposta nesta rodada.

## Decisão de 29/11/2026 sobre o teste com leitor de tela

O responsável dispensou, nesta rodada, o teste de uma aula completa com leitor de tela. O teste manual não foi executado. A verificação por teclado e a medição do contraste estão documentadas na seção anterior.

## Caderno com autenticação real em 29/11/2026

**F-002 aprovado no ambiente local.** A API Axum compilada a partir do projeto autenticou duas contas fictícias em um PostgreSQL 16 descartável. O frontend da cópia de trabalho baseada em `59bfab26` foi aberto no Chrome headless 157.0.8080.0. As duas abas compartilhavam o mesmo perfil de navegador. Uma manteve o caderno aberto enquanto a outra foi usada para entrar e sair das contas.

| Etapa | Resultado observado |
|---|---|
| Primeira entrada de A e B | A lista começou vazia para cada conta. A salvou “Registro exclusivo da conta A”. Depois da troca, B salvou “Registro exclusivo da conta B”. A API retornou um ID distinto para cada conta. |
| Nova entrada de A e B | Após sair, entrar novamente e recarregar a página do caderno, cada conta encontrou exatamente um registro. Ao reabri-lo, o texto coincidiu com a anotação daquela conta. |
| Quatro saídas | A aba do caderno limpou o texto e a lista e desabilitou o botão “Salvar sessão”. Os quatro logins e os quatro logouts retornaram HTTP 200. Depois de cada confirmação de logout, a consulta ao perfil retornou HTTP 401. |

Na primeira execução, a interface já havia limpado o caderno quando uma consulta imediata ao perfil ainda retornou HTTP 200. Como a saída no servidor é assíncrona, a execução completa aguardou a resposta do logout antes de verificar o perfil. O teste cobriu a separação das notas armazenadas neste navegador.

## Retomada da aula após 60 segundos em 30/11/2026

**F-004 aprovado no ambiente local.** Aos 60 segundos, o vídeo pausa. A pergunta permanece disponível pelo tempo que o aluno precisar. O servidor preserva o tempo assistido, mantém o quiz fechado enquanto a pergunta está pendente e aceita a resposta depois da pausa. Uma resposta errada continua exigindo a revisão do trecho.

O ensaio usou o frontend e a API Axum da cópia de trabalho baseada em `81101e36`, Chrome headless 157 e PostgreSQL 15 descartável. A conta fictícia iniciou a aula `m0l4` com 95% do vídeo já registrados e uma pergunta pendente. Esse estado inicial foi preparado para testar a retomada. O vídeo tocou no navegador e o cronômetro venceu em tempo real.

| Etapa | Resultado |
|---|---|
| Fim do prazo | O vídeo pausou, a pergunta permaneceu aberta, o progresso ficou em 95% e o quiz continuou bloqueado. |
| Recarga e retomada | Após recarregar a página, a mesma pergunta aceitava resposta e o vídeo estava pausado na posição confirmada pela API, aproximadamente 2 min 38 s. O acerto liberou o quiz e foi possível dar play novamente. |
| Conclusão | O quiz foi enviado pela interface. Depois de mais uma recarga, a página mostrou a aula concluída e a API retornou `completed`. |

O teste de integração da API também conferiu o aviso de prazo de versões anteriores do site, a tentativa de enviar novo trecho durante a pausa e uma resposta certa dois minutos após a abertura da pergunta. Passaram os cinco testes unitários do acompanhamento de vídeo, os 198 testes do frontend, TypeScript, ESLint, build, formatação e Clippy da API.

## Anexo — o que o exame não viu (lista de partida)

Itens da checklist de 87 que ficaram sem verificação ou só com verificação parcial (*). Servem de lista de partida para exames curtos de uma área só. Vários já têm prova em outro lugar: conservação de fichas, potes laterais e premiação dos torneios passam pelas campanhas de [`FULL_VALIDATION.md`](../FULL_VALIDATION.md) e pelos testes do motor; o livro único do dinheiro tem conferência automática de saldo.

- **Primeiro, antes de crescer o Jogo Real:**
  - Dinheiro sob concorrência: concorrência de carteira, idempotência de pagamentos, conciliação de saldos, queda durante a mão.
  - Pagamentos: estados e tempos de pagamento, tempo de saque, webhook, idempotência, titularidade, fraude, crédito provisório, conciliação, credenciais do provedor, disponibilidade e comparativo de fornecedores, testes de pagamento, telas de depósito e saque, erros e suporte, comprovantes, metas.
  - Antifraude: conluio, transferência disfarçada, multicontas, automação de terceiros, programa de agentes.
  - Segurança de software: histórico git e segredos*, modelagem de ameaças*, análise estática e dinâmica*, dependências*, revisão de mudanças feitas por IA*, negação de serviço, proteção de conta.
- **Depois:**
  - Integridade do jogo: aleatoriedade, embaralhamento, avaliadores, conservação de fichas, potes laterais, histórico de mão, dados visíveis ao cliente, acesso do admin às mãos, reconexão e relógio, ordem das ações.
  - Torneios: inscrição e redistribuição, sincronização de mãos, relógio, premiação, cancelamento, acordos de mesa final.
  - Operação: latência regional, publicação durante uso, escala horizontal, recuperação de desastre*, rede instável no celular*.
  - Testes: cobertura por camada*, testes de propriedade, fuzzing, mutação, simulação determinística, falhas de infraestrutura, navegador e acessibilidade*, carga prolongada, incidentes, homologação*.
  - Liquidez e comunidade: liquidez, formatos, ecologia, conversão para dinheiro real, concorrência, clubes e agentes, informação pública de integridade, moderação, recursos de mesa, distribuição do app, suporte*, indicadores*, proteção do jogador.
  - Academy: monetização (o restante do bloco foi examinado acima).

## Exame curto de dinheiro e segurança em 01/12/2026

Primeiro bloco do anexo acima: dinheiro sob concorrência, pagamentos, antifraude e segurança de software. O exame foi feito pela leitura do código, pelos testes no banco local (`poker_test_071`) e por uma busca de segredos no histórico do git. Nada foi feito na VPS.

### Achados

| Id | Gravidade | Achado | Situação |
|---|---|---|---|
| E-01 | Alta antes de crescer o Jogo Real | A detecção de robô e conluio não funciona. O painel `/api/admin/antifraud/alerts` devolve dados fixos (sempre `HEALTHY`, zero alertas e um alerta de exemplo de julho), em `API-Axum/src/admin_routes.rs:345`. O motor só alimenta o tempo de reação, com o conluio fixo em zero (`Motor-Rust/src/antifraud/mod.rs:75-82`). O bloqueio exige nota 75, mas a soma chega no máximo a 60 (robô 100 × 0,6), então nunca dispara. Os detectores de conluio e de despejo de fichas (`collusion.rs`, `chip_dumping.rs`) não recebem dados. Proteções que de fato funcionam: guarda de rede (mesmo IP ou sub-rede fora da mesma mesa e do mesmo torneio), CPF único no KYC (`058_player_protection_controls.sql`) e saque só para o CPF do cadastro. | Decisão do proprietário |
| E-02 | Média | Corrida entre o saque e o crédito provisório do PIX: a checagem de "depósito provisório pendente" lia o banco antes de travar a conta. Se o webhook creditasse o provisório (até R$ 50) nesse intervalo de milissegundos, o saque podia levar esse valor antes de o PIX liquidar. | Corrigido local em 01/12: a checagem passou para depois do `FOR UPDATE` (`API-Axum/src/payments_routes.rs:1484`) |
| E-03 | Média | Com `ENVIRONMENT=production` e o PIX em `mock` (por exemplo, sem `PIX_PROVIDER` no `.env`), o webhook do mock aceitava a assinatura feita com o segredo padrão do `docker-compose.yml`, que está público no repositório. Quem lesse o repositório poderia forjar depósito e criar saldo real. | Corrigido local em 01/12: o mock fica desligado em produção (`API-Axum/src/payment_gateway.rs:898`) e ganhou teste. A VPS usa DePix, então nada muda lá |
| E-04 | Baixa | Depois de 10 falhas seguidas no envio de um saque, o robô devolve o saldo sozinho (`API-Axum/src/payout_worker.rs:242`). Se uma das tentativas chegou ao DePix e só a resposta se perdeu, e o DePix ficou fora do ar nas tentativas seguintes, o jogador recebe o PIX e o saldo de volta. A chave de idempotência (`payment_gateway.rs:472`) protege enquanto o DePix responde. | Corrigido local em 01/12: esgotadas as tentativas, o saque vai para `HELD` e aparece em Admin → Depósitos (`API-Axum/src/payout_worker.rs`, `fail_job`). Junto, foi corrigida a leitura de `retry_count` que travava o robô na primeira falha |
| E-05 | Baixa | Não há verificação em duas etapas. O estrago de uma conta roubada fica limitado porque o saque só vai para o CPF do próprio titular. | Sugestão para quando o Jogo Real crescer: código por e-mail no saque |
| E-06 | Informativo | Histórico do git: nenhum `.env` nem arquivo de chave commitado. Sobras: um começo de chave Asaas cortado com "..." em `.env.example` (julho; inutilizável, e o Asaas de produção está desligado no código) e uma `node_modules` commitada em `0543bafc` com o exemplo público do `dotenv`. A chave PIX antiga continua no histórico (F-011). | Nada a fazer além do item F-011 |

### O que foi conferido e está certo

- Carteira: o débito confere o saldo na própria instrução (`wallet.rs:206`) e um crédito que não acha a conta desfaz a transação.
- Webhook do PIX: a assinatura DePix é conferida em tempo constante, com janela de 5 minutos, e cada evento é processado uma vez só (`payment_gateway.rs:680`, `payments_routes.rs:736`).
- Saque: reserva atômica, só para o mesmo CPF do KYC (`payments_routes.rs:1384`), acima do teto vai para revisão manual, e o robô de envio pega cada saque uma vez só (`payout_worker.rs:127`, `SKIP LOCKED`), com chave de idempotência no DePix.
- Queda do servidor: as fichas de quem estava sentado voltam à carteira no boot, e as mesas no meio de uma mão ficam fora disso, com recuperação própria (`main.rs:87`).
- Limite de tentativas no Redis para login, cadastro, depósito e saque; senhas com bcrypt e trava de conta.
- Análise automática: o CI roda `cargo audit --deny warnings` e `npm run audit:security`.

### Testes rodados

`payments_tests` (6), `depix_webhook_tests` (4), `red_team_simulation_tests` (4) e os testes de pagamento da biblioteca: todos passaram antes e depois das correções. `concurrency_ws_tests` exige a feature `full-validation` e roda na campanha de [`FULL_VALIDATION.md`](../FULL_VALIDATION.md).

### Fora deste exame

Programa de agentes (transferência disfarçada pela comissão), dinheiro dos torneios (já coberto pelas campanhas de validação), negação de serviço e acesso do admin às mãos.
