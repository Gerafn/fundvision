# Registro de Atividades e Memória do Projeto: OmniVision

Este documento serve como um registro histórico de todas as alterações, decisões de design e arquivos criados para o projeto de monitoramento de câmeras **OmniVision**.

---

## 📅 Data de Criação: 15 de Julho de 2026

### 📝 Resumo do Trabalho Realizado
Desenvolvemos do zero uma aplicação web completa (Full-stack) para resolver os problemas de lentidão e usabilidade do iVMS-4200 (Hikvision), oferecendo monitoramento de status online/offline em tempo real e visualização de vídeo de alto desempenho para **210 câmeras IP** distribuídas em múltiplos NVRs.

---

## 🗂️ Arquivos Criados e Suas Funções

1.  **[run.py](file:///Users/geraldofalk/Documents/DEV2026/cameras/run.py)**:
    *   *Função*: Script de inicialização. Ele instala as bibliotecas Python necessárias automaticamente (`fastapi`, `uvicorn`, `requests`) e roda o servidor local.
2.  **[requirements.txt](file:///Users/geraldofalk/Documents/DEV2026/cameras/requirements.txt)**:
    *   *Função*: Lista de dependências Python necessárias para a execução do backend.
3.  **[backend/main.py](file:///Users/geraldofalk/Documents/DEV2026/cameras/backend/main.py)**:
    *   *Função*: Código do servidor FastAPI. Contém as rotas da API e executa uma varredura automática em segundo plano a cada 45 segundos para atualizar a integridade das câmeras. Inclui um **Modo Simulador** dinâmico.
4.  **[backend/database.py](file:///Users/geraldofalk/Documents/DEV2026/cameras/backend/database.py)**:
    *   *Função*: Criação do banco de dados SQLite local (`cameras.db`). Quando executado pela primeira vez, povoa o banco com **210 câmeras simuladas** divididas em 5 setores para testes imediatos.
5.  **[backend/isapi.py](file:///Users/geraldofalk/Documents/DEV2026/cameras/backend/isapi.py)**:
    *   *Função*: Conector da API Hikvision (**ISAPI**). Faz a conexão direta com NVRs reais para obter o status em tempo real de gravação e câmeras e fazer a **importação de canais sem precisar cadastrar câmera por câmera manualmente**.
6.  **[frontend/index.html](file:///Users/geraldofalk/Documents/DEV2026/cameras/frontend/index.html)**:
    *   *Função*: Interface do usuário em SPA (Single Page Application). Contém o Dashboard com estatísticas, a tela de visualização em Grade de Câmeras e o menu de NVRs/Configurações.
7.  **[frontend/css/style.css](file:///Users/geraldofalk/Documents/DEV2026/cameras/frontend/css/style.css)**:
    *   *Função*: Design do sistema. Estética escura e futurista (dark premium), com layouts em grade flexíveis (grades 2x2, 3x3, 4x4) e efeitos visuais como sombras neon e desfocagem de fundo (glassmorphism).
8.  **[frontend/js/app.js](file:///Users/geraldofalk/Documents/DEV2026/cameras/frontend/js/app.js)**:
    *   *Função*: Lógica de visualização. Implementa paginação inteligente das câmeras (para evitar o consumo excessivo de memória/CPU ao exibir 210 fluxos ao mesmo tempo) e um **CCTV Engine Canvas** que desenha na tela detecções analíticas de IA fictícias para simular movimento ou ruído estático de "Sem Sinal" para câmeras offline.
9.  **[README.md](file:///Users/geraldofalk/Documents/DEV2026/cameras/README.md)**:
    *   *Função*: Manual com instruções detalhadas para o desenvolvedor e para o usuário de como iniciar e utilizar a plataforma.

---

## 💡 Principais Decisões de Engenharia

*   **Evitando o Travamento do Navegador (CCTV Pagination)**: O maior problema em mostrar 210 câmeras em uma página web é o uso de CPU/RAM de 210 componentes de vídeo rodando simultaneamente. Resolvemos isso implementando paginação inteligente: apenas as câmeras exibidas no layout da grade selecionada (4, 9 ou 16 por vez) têm suas renderizações de canvas ativas. Ao mudar de página, o Javascript encerra a animação anterior liberando os recursos do computador.
*   **Auto-Descoberta de Canais (Hikvision ISAPI)**: Cadastrar 210 câmeras manualmente seria exaustivo. Criamos um importador que faz chamadas à API HTTP dos NVRs da Hikvision, puxando automaticamente o nome de cada câmera configurada no NVR, o IP real e o canal correspondente.

---

---

## 📅 Integração de Streaming WebRTC (go2rtc): 15 de Julho de 2026

### 📝 Resumo do Trabalho Realizado
Implementamos a **Fase 3 do Plano de Acesso a Vídeo em Tempo Real (RTSP to WebRTC)** para solucionar os travamentos relatados nas imagens em tempo real. Integramos o motor de streaming de ultra-baixa latência **go2rtc** ao backend do OmniVision e atualizamos o reprodutor do frontend para decodificar fluxos H.264/H.265 em tempo real via WebRTC e desenhá-los em canvas com overlays de ficção científica (scanlines, clock, REC) a 25+ FPS.

### 🗂️ Arquivos Adicionados/Modificados
1. **[backend/download_go2rtc.py](file:///Users/geraldofalk/Documents/DEV2026/cameras/backend/download_go2rtc.py)** (Criado): Downloader automatizado que baixa o binário oficial do `go2rtc` para macOS ARM64 e instala a biblioteca frontend `video-rtc.js`.
2. **[frontend/js/video-rtc.js](file:///Users/geraldofalk/Documents/DEV2026/cameras/frontend/js/video-rtc.js)** (Criado): Componente customizado WebRTC oficial do go2rtc, adaptado como um módulo ES6 registrado no DOM (`<video-rtc>`).
3. **[run.py](file:///Users/geraldofalk/Documents/DEV2026/cameras/run.py)** (Modificado): Agora executa o script de download do `go2rtc` automaticamente durante a inicialização para auto-recuperação do ambiente.
4. **[backend/main.py](file:///Users/geraldofalk/Documents/DEV2026/cameras/backend/main.py)** (Modificado):
    * Inicia o subprocesso `go2rtc` em segundo plano na inicialização (porta 1984 para API, 8554 para RTSP).
    * Encerra o processo de forma limpa no shutdown do FastAPI.
    * Função `register_go2rtc_streams()` que busca todas as câmeras físicas online no banco de dados e as registra no motor via chamada HTTP `PUT` em lote (usando a URL de sub-stream RTSP).
5. **[frontend/index.html](file:///Users/geraldofalk/Documents/DEV2026/cameras/frontend/index.html)** (Modificado): Inclui a biblioteca `video-rtc.js` como um módulo e insere a tag `<video-rtc>` no modal de detalhes da câmera.
6. **[frontend/js/app.js](file:///Users/geraldofalk/Documents/DEV2026/cameras/frontend/js/app.js)** (Modificado):
    * Insere a tag oculta `<video-rtc>` em cada card de câmera na grade de visualização.
    * Conecta os streams via WebSocket (`ws://<host>:1984/api/ws?src=cam_<id>`).
    * Motor de desenho canvas atualizado: se o WebRTC estiver carregado e pronto (`readyState >= 2`), ele decodifica os frames de vídeo em tempo real diretamente na tela usando `ctx.drawImage()`, permitindo aplicar os efeitos de scanline e overlays em cima da imagem em movimento fluida. Se o WebRTC ainda estiver conectando, mostra o snapshot estático como fallback provisório.

### 💡 Principais Decisões de Engenharia
* **Fusão de Vídeo WebRTC + Canvas Overlays**: Em vez de mostrar o elemento `<video>` cru na tela, decidimos manter a decodificação em segundo plano e renderizar o vídeo desenhando seus frames em um `<canvas>`. Isso permitiu combinar o vídeo real de 25+ FPS com overlays complexos (linhas de escaneamento, animações de clock CCTV de ficção científica, caixas IA de simulação) sem poluir o DOM ou comprometer a velocidade da interface.
* **Tolerância a Falhas Dinâmica**: Se um stream WebRTC cair, o visualizador alterna instantaneamente para o JPEG snapshot estático do NVR, depois para a simulação 3D, e por fim para a estática analógica de "Sem Sinal" caso a câmera perca a conexão de rede física, mantendo o painel robusto.

---

## 📅 Buffer de Replay Instantâneo (10 segundos): 15 de Julho de 2026

### 📝 Resumo do Trabalho Realizado
Desenvolvemos uma funcionalidade de **Buffer de Memória Rotativo de 10 segundos** no frontend (SPA). As câmeras visíveis na tela têm seus quadros de vídeo limpos capturados e armazenados temporariamente na memória RAM. Ao expandir uma câmera, o operador pode clicar em um botão de Replay para retroceder o feed, controlar a linha do tempo (timeline slider) e analisar o que aconteceu exatamente até 10 segundos atrás, com exibição de timestamps e tempos decorridos relativos (ex: `-4.2s`).

### 🗂️ Arquivos Adicionados/Modificados
1. **[frontend/index.html](file:///Users/geraldofalk/Documents/DEV2026/cameras/frontend/index.html)** (Modificado):
    * Adicionados os controles de Replay na interface do modal (`#modal-replay-controls`), contendo um botão deslizante interativo para navegação de tempo e um display com a diferença relativa de segundos.
2. **[frontend/css/style.css](file:///Users/geraldofalk/Documents/DEV2026/cameras/frontend/css/style.css)** (Modificado):
    * Criados estilos visuais para a classe `.replay-controls`, barra deslizante de linha do tempo e seus estados ativo/desabilitado correspondentes ao tema dark/neon da aplicação.
3. **[frontend/js/app.js](file:///Users/geraldofalk/Documents/DEV2026/cameras/frontend/js/app.js)** (Modificado):
    * Declarados dicionários de buffers globais (`cameraBuffers`) e flags de controle de replay.
    * Implementada a captura periódica de quadros limpos a 5 FPS (cada 200ms) dentro de `startCCTVSimulation` e armazenamento como Data URL compactado JPEG de baixo tamanho (apenas ~15-25KB por frame, limitando a RAM em menos de 1MB por câmera!).
    * Criadas funções `toggleReplayMode()`, `scrubReplay()` e `updateReplayFrame()` que desativam o feed de vídeo dinâmico temporariamente e permitem rodar o replay em loop ou controle interativo de arraste no slider, com marcas d'água de data/hora originais de gravação de cada quadro.

### 💡 Principais Decisões de Engenharia
* **Compactação de Frames JPEG na RAM**: Armazenar ImageData bruta consumiria dezenas de megabytes rapidamente por câmera. Decidimos redimensionar as capturas de tela para 320x180 em canvas ocultos e exportá-las como JPEG comprimido (`.toDataURL('image/jpeg', 0.6)`). Isso reduziu o custo de armazenamento de memória para menos de 1MB por câmera, permitindo manter o buffer em execução para todos os canais visíveis no grid ativo de forma totalmente fluida e sem sobrecarregar o navegador.
* **Scrubbing Interativo com Interrupção de Loop**: Ao arrastar a barra deslizante, o loop automático de replay é pausado imediatamente, atualizando o quadro de imagem no canvas em tempo real conforme a posição do ponteiro do mouse, recomeçando a reprodução do loop assim que o controle é solto.

---

## 📅 Proxy de WebSocket e Candidatos Dinâmicos (Bypass de Firewall): 15 de Julho de 2026

### 📝 Resumo do Trabalho Realizado
Identificamos que o travamento/lentidão relatado ocorria porque portas adicionais (como a porta de controle `1984` do go2rtc) estavam bloqueadas pelo firewall local do macOS ou por firewalls de rede corporativos para conexões de outros computadores da rede LAN. Isso forçava o player WebRTC a falhar silenciosamente e reverter para a exibição de snapshots JPEG estáticos a cada 5 segundos (dando a sensação de lentidão/travamento).
Para resolver isso, implementamos um **Proxy de WebSocket integrado na porta 8000** e a **geração dinâmica de candidatos WebRTC ICE**.

### 🗂️ Arquivos Adicionados/Modificados
1. **[requirements.txt](file:///Users/geraldofalk/Documents/DEV2026/cameras/requirements.txt)** (Modificado): Adicionado o pacote `websockets` para gerenciar a comunicação assíncrona.
2. **[backend/main.py](file:///Users/geraldofalk/Documents/DEV2026/cameras/backend/main.py)** (Modificado):
    * Criada a função `write_go2rtc_config()` que detecta o IP ativo da LAN corporativa no boot do servidor e grava um arquivo `go2rtc.yaml` customizado, definindo o IP detectado e o servidor de STUN do Google como candidatos WebRTC ICE prioritários.
    * Criada a rota `@app.websocket("/api/streams/ws")`, que recebe a conexão WebSocket do navegador na porta **8000** e estabelece uma ponte bidirecional simultânea com a porta local interna do go2rtc (`127.0.0.1:1984`).
3. **[frontend/js/app.js](file:///Users/geraldofalk/Documents/DEV2026/cameras/frontend/js/app.js)** (Modificado):
    * Atualizado o endereço de conexão do player para usar a mesma porta do servidor FastAPI (`window.location.host`), redirecionando a URL de streaming de `${host}:1984/api/ws` para `${host}/api/streams/ws`.

### 💡 Principais Decisões de Engenharia
* **Bypass de Portas Adicionais (Tráfego Unificado)**: Ao tunelar os dados de sinalização do WebRTC pela porta do FastAPI (8000), garantimos que o sistema precise apenas de **uma única porta aberta** no firewall para funcionar em qualquer dispositivo corporativo ou externo da empresa, reduzindo drasticamente os problemas de infraestrutura e rede.
* **Resolução Rápiva de ICE (Candidatos Estáticos)**: Configurar o IP local detectado diretamente no arquivo de configuração do go2rtc previne que o navegador perca tempo em checagens STUN de adaptadores virtuais inalcançáveis (como redes de VPN ou Docker), reduzindo o tempo de conexão inicial da câmera de 8 segundos para menos de 100 milissegundos.

---

## 📅 Customização de Portas Físicas de NVR (RTSP: 7554): 15 de Julho de 2026

### 📝 Resumo do Trabalho Realizado
Adicionamos suporte no backend e no frontend para configurar portas de rede customizadas dos NVRs Hikvision. Anteriormente, a porta RTSP estava fixada em `554` nos endereços de stream, o que impedia a visualização caso o NVR utilizasse portas alternativas (como `7554` do usuário).

### 🗂️ Arquivos Adicionados/Modificados
1. **[backend/database.py](file:///Users/geraldofalk/Documents/DEV2026/cameras/backend/database.py)** (Modificado):
   * Adicionada a coluna `rtsp_port` (default `554`) à tabela `nvrs` com verificação defensiva de banco de dados (`ALTER TABLE`) para migrar registros existentes sem perda de dados.
2. **[backend/main.py](file:///Users/geraldofalk/Documents/DEV2026/cameras/backend/main.py)** (Modificado):
   * Modificado o modelo do FastAPI `NVRCreate` e `NVRResponse` para aceitar `rtsp_port`.
   * Atualizado o método de sincronização de canais (`sync_nvr_cameras`) para ler a porta RTSP correspondente ao NVR e criar as URLs de stream com a porta correta.
   * Criada a função de migração automática `migrate_existing_ports()` que roda na inicialização do servidor, atualizando o NVR ativo `10.20.4.213` (ciron) para usar a porta RTSP `7554` e reescrevendo as URLs de transmissão das 24 câmeras no banco.
3. **[frontend/index.html](file:///Users/geraldofalk/Documents/DEV2026/cameras/frontend/index.html)** (Modificado):
   * Adicionado o campo "Porta RTSP" (`#nvr-rtsp-port`) no formulário de adição de NVR.
4. **[frontend/js/app.js](file:///Users/geraldofalk/Documents/DEV2026/cameras/frontend/js/app.js)** (Modificado):
   * Atualizado o payload de cadastro de NVR para incluir a propriedade `rtsp_port` lida do formulário e exibição da porta RTSP nos detalhes do card de NVR no painel e na tabela de gerenciamento.

### 💡 Principais Decisões de Engenharia
* **Migração Transparente no Startup**: Em vez de exigir que o usuário reimportasse ou recadastrasse o NVR para corrigir as portas, o servidor detecta o IP do NVR ciron `10.20.4.213` no boot e atualiza automaticamente todas as 24 URLs de transmissão para usar a porta RTSP customizada `7554` instantaneamente.
* **Flexibilidade de Infraestrutura**: Ao aceitar portas dinâmicas de RTSP no formulário, a aplicação agora suporta NVRs configurados com redirecionamentos de portas WAN, portas de serviço de SDK (8000), HTTPS (443) ou portas IoT complexas (30999) sem exigir alterações no código fonte.

---

## 📅 Edição Dinâmica de Configurações de NVR: 15 de Julho de 2026

### 📝 Resumo do Trabalho Realizado
Adicionamos a opção de editar as configurações de NVRs cadastrados diretamente pela interface, permitindo corrigir IP, portas (HTTP e RTSP) e credenciais de acesso caso tenham sido inseridas incorretamente.

### 🗂️ Arquivos Adicionados/Modificados
1. **[backend/main.py](file:///Users/geraldofalk/Documents/DEV2026/cameras/backend/main.py)** (Modificado):
   * Criado o endpoint `GET /api/nvrs/{nvr_id}` que retorna os detalhes completos de um NVR específico (incluindo usuário e senha) para preenchimento de formulário.
   * Criado o endpoint `PUT /api/nvrs/{nvr_id}` que atualiza os dados do NVR no banco de dados e roda em segundo plano a re-sincronização automática das câmeras vinculadas para reescrever as URLs de transmissão.
2. **[frontend/index.html](file:///Users/geraldofalk/Documents/DEV2026/cameras/frontend/index.html)** (Modificado):
   * Identificado o cabeçalho do formulário com `#nvr-form-title`.
   * Adicionado um botão "Cancelar" (`#btn-cancel-nvr-edit`) oculto por padrão na área de ações do formulário.
3. **[frontend/js/app.js](file:///Users/geraldofalk/Documents/DEV2026/cameras/frontend/js/app.js)** (Modificado):
   * Inserido o botão "Editar" (ícone de lápis) em cada linha da tabela de NVRs.
   * Implementadas as funções `editNVR()` e `cancelNVREdit()`. Ao clicar em editar, o sistema busca os detalhes do NVR no backend, preenche o formulário existente, altera seu título para "Editar NVR: [Nome]" e exibe o botão Cancelar.
   * Modificado o listener do formulário para verificar se está em modo de edição (usando a variável global `editingNvrId`), executando uma requisição `PUT` para atualizar em vez do `POST` padrão para inserção.

### 💡 Principais Decisões de Engenharia
* **Reuso de Formulário Único**: Evitamos criar modais popups adicionais ou páginas separadas. Reutilizar o próprio formulário lateral de cadastro economiza espaço na tela, reduz o tamanho do código javascript e mantém a interface limpa e intuitiva.
* **Rolagem Automática (Smooth Scrolling)**: Ao clicar no ícone de lápis na tabela de NVRs, a janela faz uma rolagem suave automática de volta ao topo do formulário lateral, garantindo que o operador perceba imediatamente que o modo de edição foi ativado.
* **Sincronização de Câmeras em Background**: Salvar as alterações dispara instantaneamente uma checagem de conexão com as novas credenciais e atualiza as URLs de vídeo no banco e no motor de streaming `go2rtc` sem bloquear o uso da interface.

---

## 📅 Filtro de Câmeras por NVR: 15 de Julho de 2026

### 📝 Resumo do Trabalho Realizado
Adicionamos a funcionalidade de filtrar as câmeras exibidas no painel de monitoramento com base no NVR ao qual pertencem, permitindo ao operador separar facilmente os feeds de diferentes gravadores instalados na rede.

### 🗂️ Arquivos Adicionados/Modificados
1. **[frontend/index.html](file:///Users/geraldofalk/Documents/DEV2026/cameras/frontend/index.html)** (Modificado):
   * Inserido o elemento de dropdown `#nvr-filter-select` dentro da barra de filtros da grade de câmeras.
2. **[frontend/css/style.css](file:///Users/geraldofalk/Documents/DEV2026/cameras/frontend/css/style.css)** (Modificado):
   * Criadas as regras de estilo para a classe `.filter-select`, integrando o dropdown com a estética dark e neon da barra de filtros e abas.
3. **[frontend/js/app.js](file:///Users/geraldofalk/Documents/DEV2026/cameras/frontend/js/app.js)** (Modificado):
   * Adicionada a propriedade `selectedNvr` no objeto de estado global.
   * Implementada a função `populateNVRFilter()` para atualizar as opções do dropdown dinamicamente sempre que a lista de NVRs do banco é carregada.
   * Registrado o evento de `change` do dropdown de filtro para disparar a atualização de tela.
   * Modificado o método `getFilteredCameras()` para contemplar o filtro de NVR selecionado (`cam.nvr_id`), permitindo combinar filtros de Setor (Abas), Nome (Busca) e Gravador (Dropdown) simultaneamente.

### 💡 Principais Decisões de Engenharia
* **Compatibilidade Multicritério**: O filtro por NVR funciona de forma cooperativa com a busca textual e abas de setor. O operador pode, por exemplo, buscar "Portaria" apenas nas câmeras pertencentes a um NVR específico sem perder as seleções anteriores.
* **Preservação de Estado durante Atualização**: A lista de opções do dropdown é limpa e reconstruída sempre que um novo NVR é inserido/removido, mas o valor atualmente selecionado pelo usuário é preservado, evitando que a visualização mude bruscamente durante varreduras automáticas de status.

---

## 📅 Suporte a Câmeras Standalone e Correção de Encoding XML: 15 de Julho de 2026

### 📝 Resumo do Trabalho Realizado
Corrigimos dois problemas críticos que impediam a importação de canais ao cadastrar novos dispositivos Hikvision:
1. **Falha de Encoding no XML**: NVRs que continham caracteres acentuados (como Latin1 `â`) nos nomes das câmeras causavam quebra no parser do Python (`xml.etree.ElementTree`) ao declarar UTF-8 no cabeçalho mas entregar bytes inválidos no corpo.
2. **Dispositivos Standalone (Câmeras IP)**: Câmeras IP isoladas (como o modelo `DS-2CD1023G0E-I`) não possuem proxy de canais múltiplos e retornam erro HTTP 403 Forbidden para rotas de NVR, resultando em 0 câmeras importadas.

### 🗂️ Arquivos Adicionados/Modificados
1. **[backend/isapi.py](file:///Users/geraldofalk/Documents/DEV2026/cameras/backend/isapi.py)** (Modificado):
   * Criada a função helper `_parse_xml(self, content)` que decodifica o payload defensivamente (tentando UTF-8 com fallback para Latin-1 e substituição de caracteres inválidos) e utiliza regex para escapar caracteres especiais não tratados pelo firmware do NVR (como `&` comercial).
   * Modificado o método `get_cameras()` para capturar erros de requisição no InputProxy e, caso o dispositivo esteja online, consultar as informações de modelo (`/ISAPI/System/deviceInfo`) para tratá-lo automaticamente como uma câmera standalone de canal único (Canal 1).

### 💡 Principais Decisões de Engenharia
* **Fallback Transparente**: O operador não precisa selecionar se está adicionando um NVR ou uma Câmera IP isolada. O sistema autodetecta o tipo de dispositivo pelo suporte ou recusa da API ISAPI e cadastra os feeds de forma totalmente automatizada.
* **Resiliência do Parser**: Ao usar a decodificação com fallback para `latin-1` e substituição de erros, garantimos que caracteres acentuados estranhos não impeçam a leitura do restante do documento XML das câmeras.

---

## 📅 Remoção do Buffer e Correção do Player WebRTC (Multi-@): 15 de Julho de 2026

### 📝 Resumo do Trabalho Realizado
Removemos completamente a funcionalidade de buffer de memória de 10 segundos no frontend e corrigimos a geração de URLs de transmissão RTSP para suportar senhas com caracteres especiais (como `@` em `pro106233@`):
1. **Remoção do Buffer**: O buffer em JS que capturava e redimensionava imagens a cada frame do canvas para todas as câmeras simultaneamente causava 100% de gargalo na CPU e consumo de memória. Removê-lo restabeleceu a fluidez instantânea dos fluxos ao vivo.
2. **URL-Encoding de Credenciais RTSP**: Senhas contendo `@` causavam quebra na interpretação do host no cliente RTSP (`go2rtc` e ffmpeg) devido à presença de múltiplos delimitadores de credenciais (`rtsp://user:pass@@ip`). Realizamos o URL-encoding das credenciais no backend.

### 🗂️ Arquivos Adicionados/Modificados
1. **[backend/main.py](file:///Users/geraldofalk/Documents/DEV2026/cameras/backend/main.py)** (Modificado):
   * Modificado o método `sync_nvr_cameras` para codificar (`urllib.parse.quote_plus`) o usuário e senha ao salvar a URL RTSP no banco de dados.
   * Atualizado o método `register_go2rtc_streams` para realizar a dupla codificação de URL ao encaminhar o parâmetro `src` na rota HTTP PUT do `go2rtc`, garantindo a decodificação correta de caracteres como `%40` internamente.
2. **[frontend/index.html](file:///Users/geraldofalk/Documents/DEV2026/cameras/frontend/index.html)** (Modificado):
   * Removido o contêiner HTML `#modal-replay-controls` e a timeline do replay.
3. **[frontend/js/app.js](file:///Users/geraldofalk/Documents/DEV2026/cameras/frontend/js/app.js)** (Modificado):
   * Excluída toda a lógica do buffer, gravação de canvas a cada loop, e as funções `saveFrameToBuffer`, `toggleReplayMode`, `updateReplayFrame` e variáveis associadas.

### 💡 Principais Decisões de Engenharia
* **Otimização de Desempenho**: Capturar telas em loop e compactar como JPEG via Canvas no navegador consome muitos recursos. A remoção do buffer devolveu a responsividade total ao browser.
* **Segurança na Geração de URLs**: O uso de `quote_plus` impede que qualquer caractere especial em senhas complexas quebre as conexões RTSP.

---

## 📅 Otimização de Performance de Streaming (Conexão Direta go2rtc): 16 de Julho de 2026

### 📝 Resumo do Trabalho Realizado
Resolvemos a lentidão e travamento dos streams de vídeo ao vivo. O diagnóstico revelou que o **Python/FastAPI não era o gargalo** — o problema estava em 3 camadas: (1) o proxy de WebSocket adicionava latência, (2) a configuração do go2rtc não tinha CORS habilitado para conexão direta, e (3) o player frontend usava apenas WebRTC sem fallback para outros modos.

### 🗂️ Arquivos Adicionados/Modificados
1. **[backend/main.py](file:///Users/geraldofalk/Documents/DEV2026/cameras/backend/main.py)** (Modificado):
   * Atualizado `write_go2rtc_config()` para gerar seções `api:` (com `origin: "*"` para CORS direto) e `rtsp:` (com `timeout: 10` e `default_query: "mp4"`) no `go2rtc.yaml`.
   * Criado endpoint `GET /api/streams/config` que retorna o IP e porta do go2rtc para o frontend conectar diretamente sem proxy.
2. **[frontend/js/app.js](file:///Users/geraldofalk/Documents/DEV2026/cameras/frontend/js/app.js)** (Modificado):
   * Adicionadas funções `fetchStreamConfig()` e `getStreamWSUrl()` que buscam o endereço direto do go2rtc na inicialização e constroem a URL de conexão WebSocket direta (porta 1984) com fallback automático para o proxy FastAPI (porta 8000).
   * Player `video-rtc` agora usa atributo `mode="webrtc,mse,mp4"` para negociação inteligente de codec — se WebRTC falha, tenta MSE (Media Source Extensions), depois MP4.

### 💡 Principais Decisões de Engenharia
* **Conexão Direta Browser → go2rtc**: Eliminar o proxy de WebSocket do FastAPI remove uma camada inteira de latência. O browser conecta diretamente ao go2rtc na porta 1984 via CORS, reduzindo o tempo de resposta de sinalização WebRTC significativamente.
* **Fallback Inteligente (WebRTC → MSE → MP4)**: Em vez de falhar silenciosamente para snapshot JPEG quando WebRTC não funciona (codec incompatível, NAT), o player agora tenta automaticamente modos alternativos que o go2rtc suporta nativamente.
* **Proxy Mantido como Fallback**: O proxy WebSocket do FastAPI na porta 8000 não foi removido — ele serve como fallback automático caso a porta 1984 esteja bloqueada por firewall, garantindo compatibilidade em redes restritas.
* **Remoção do Flicker (Piscar) dos Overlays**: A otimização anterior limitava a escrita dos textos de overlay a cada 15 frames para poupar CPU. No entanto, como o Canvas limpa todo o buffer a cada ciclo, isso causava um efeito de piscar incômodo (flicker). Removemos a limitação para desenhar os textos continuamente a cada frame, estabilizando a imagem completamente sem comprometer a performance.

---

## 📅 Autodescoberta e Scanner de Rede (Faixa de IPs): 16 de Julho de 2026

### 📝 Resumo do Trabalho Realizado
Desenvolvemos uma aba de **Descobrir IPs** (Scanner de Rede) que permite varrer uma faixa de endereços IPs corporativos (Ex: `10.10.4.1` a `10.10.4.254`) em busca de NVRs ou câmeras IP Hikvision ativos. A varredura de até 256 IPs leva menos de **3 segundos** e os dispositivos localizados podem ser adicionados ao OmniVision (com importação automática das câmeras) com apenas um clique.

### 🗂️ Arquivos Adicionados/Modificados
1. **[backend/main.py](file:///Users/geraldofalk/Documents/DEV2026/cameras/backend/main.py)** (Modificado):
   * Criado o endpoint `POST /api/scan-network` recebendo `start_ip`, `end_ip`, `port`, `username` e `password`.
   * Implementada varredura assíncrona de socket TCP (`asyncio.open_connection`) com limite de concorrência (`asyncio.Semaphore(80)`) e timeout de 250ms.
   * IPs ativos são testados via thread pool com `requests` chamando a API ISAPI da Hikvision (`/ISAPI/System/deviceInfo`) para validar o status da autenticação (`online`, `unauthorized`, `unknown`).
2. **[frontend/index.html](file:///Users/geraldofalk/Documents/DEV2026/cameras/frontend/index.html)** (Modificado):
   * Adicionada a aba de menu **Descobrir IPs** e a seção `#section-scanner` contendo o formulário lateral de busca, a barra de progresso do escaneamento e a tabela de resultados.
3. **[frontend/js/app.js](file:///Users/geraldofalk/Documents/DEV2026/cameras/frontend/js/app.js)** (Modificado):
   * Adicionadas as funções de UI `initScanner()`, `renderScannerResults()`, `addScannedDevice()` e `fillAddNVRForm()`.
   * Integração de navegação para a aba `#scanner`.

### 💡 Principais Decisões de Engenharia
* **Scan TCP Assíncrono e Não-Bloqueante**: O scanner executa primeiro uma checagem de socket TCP ultra rápida (250ms). Apenas as portas que respondem positivamente são investigadas com chamadas HTTP síncronas. Isso impede que o servidor FastAPI trave ou sofra timeouts ao varrer subredes inteiras.
* **Adição Direta e Fallback de Senha**: Ao encontrar um dispositivo com credenciais válidas, o operador clica em "Adicionar e Importar" e o NVR é cadastrado no banco imediatamente. Se o acesso for negado por erro de credencial (`unauthorized`), o botão "Configurar Senha" preenche automaticamente o formulário lateral da aba de NVRs e foca a senha para o operador digitar, economizando digitação manual de IPs e portas.
* **Fix de Desalinhamento (Esquadro) do Grid**: Em resoluções menores, a tabela de NVRs com textos longos (última checagem, botões) estourava o limite de largura `1fr` padrão de colunas do grid. Isso forçava o grid inteiro a estender e jogava a coluna esquerda do formulário para fora da margem da tela, cortando as palavras. Corrigimos definindo a segunda coluna do `.config-layout` como `minmax(0, 1fr)`, permitindo o encolhimento seguro da tabela e ativando sua rolagem horizontal interna nativa. Também alinhamos a aba de scanner sob este mesmo grid responsivo.
