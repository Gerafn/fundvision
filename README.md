# OmniVision - Monitoramento e Streaming de Câmeras IP

Este é um sistema web customizado, de alta performance e visual premium, projetado especificamente para gerenciar, monitorar e visualizar **210+ câmeras IP** distribuídas em vários **NVRs Hikvision**.

---

## 🚀 Como Executar o Sistema

### Passo 1: Pré-requisitos
Certifique-se de ter o Python 3 instalado no sistema.

### Passo 2: Executar o Servidor
Basta executar o script de inicialização na raiz do projeto. Ele se encarregará de verificar as dependências, instalar o que for necessário (`fastapi`, `uvicorn`, `requests`) e iniciar o servidor.

No terminal, execute:
```bash
python3 run.py
```

### Passo 3: Acessar a Interface
Abra o navegador e acesse o endereço:
👉 **[http://localhost:8000](http://localhost:8000)**

---

## 🛠️ Arquitetura e Estrutura do Projeto

O projeto está organizado da seguinte forma:

*   **`run.py`**: Script centralizador que instala dependências e inicializa o servidor FastAPI.
*   **`requirements.txt`**: Lista de pacotes Python necessários.
*   **`backend/`**:
    *   `main.py`: APIs REST (Endpoints para status global, gerenciamento de NVRs, câmeras e grupos) e serviço de varredura em segundo plano.
    *   `database.py`: Banco de dados SQLite local, com auto-semeadura (seeding) de 210 câmeras de exemplo quando executado pela primeira vez.
    *   `isapi.py`: Cliente HTTP Hikvision ISAPI (com suporte a Digest & Basic Auth) para coletar a lista de câmeras e statuses automaticamente dos NVRs reais.
*   **`frontend/`**:
    *   `index.html`: Layout da aplicação contendo Sidebar, painel de métricas, listas e modais.
    *   `css/style.css`: Estilo dark premium com visual moderno, sombras neon, micro-animações e responsividade.
    *   `js/app.js`: Lógica de rotas locais, busca dinâmica de APIs e o **CCTV Engine Canvas** (que renderiza simulações analíticas de IA nas câmeras online e ruído estático analógico nas offline, mantendo a performance do navegador excelente através de paginação dinâmica).

---

## ⚡ Modo Simulador vs. Modo Real

1.  **Modo Simulador**: Ativo por padrão se os NVRs cadastrados forem os de simulação padrão (`192.168.1.10`, `192.168.1.11` e `192.168.1.12`). Ele gera 210 câmeras de exemplo distribuídas em 5 setores diferentes, alterando dinamicamente o status de algumas câmeras a cada varredura automática para demonstrar a interatividade do painel.
2.  **Modo Real**: Assim que você cadastrar o IP de um NVR Hikvision real da sua empresa na tela de **NVRs & Config**, o sistema tentará se conectar à API ISAPI real do aparelho, importando todos os seus canais, IPs reais e sincronizando os statuses reais das câmeras em tempo real.
