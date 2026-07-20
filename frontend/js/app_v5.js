// State Management
const state = {
    activePage: 'dashboard',
    status: {},
    cameras: [],
    nvrs: [],
    groups: ['Todos'],
    selectedGroup: 'all',
    selectedCompanyFilter: 'all',
    selectedNvr: 'all',
    dashboardSelectedNvr: 'all',
    searchQuery: '',
    gridCols: 3,
    currentPage: 1,
    pageSize: 9, // Updated based on grid layout (2x2 = 4, 3x3 = 9, 4x4 = 16)
    animationFrames: {}, // Store requestAnimationFrame IDs keyed by camera ID
    selectedCamera: null, // For detail modal
    backendConnected: false,
    refreshIntervalId: null,
    user: null,
    selectedCompany: 'all'
};

// API Base URL
const API_URL = ''; // Relative path because backend serves frontend

// Intercept fetch calls globally to inject X-User-Id header
const originalFetch = window.fetch;
window.fetch = function(url, options = {}) {
    if (state.user && state.user.id) {
        options.headers = options.headers || {};
        options.headers['X-User-Id'] = state.user.id.toString();
    }
    return originalFetch(url, options);
};

// Stream Config (cached from backend - go2rtc direct address)
let streamConfig = null;
let useDirectGo2rtc = false;

async function fetchStreamConfig() {
    try {
        const response = await fetch(`${API_URL}/api/streams/config`);
        if (response.ok) {
            streamConfig = await response.json();
            console.log('Stream config loaded:', streamConfig);
            
            // Test if the browser can directly reach go2rtc port 1984 (bypassing firewalls/CORS)
            const host = window.location.hostname || '127.0.0.1';
            const testUrl = `http://${host}:1984/api/streams`;
            
            try {
                const controller = new AbortController();
                const timeoutId = setTimeout(() => controller.abort(), 1200);
                
                const testRes = await fetch(testUrl, { 
                    method: 'GET',
                    signal: controller.signal,
                    mode: 'cors'
                });
                clearTimeout(timeoutId);
                
                if (testRes.ok) {
                    useDirectGo2rtc = true;
                    console.log('Direct connection to go2rtc (port 1984) is AVAILABLE. Latency optimized.');
                }
            } catch (err) {
                console.warn('Direct connection to go2rtc (port 1984) is BLOCKED or unavailable. Falling back to FastAPI proxy.', err);
            }
        }
    } catch (e) {
        console.warn('Could not fetch stream config, will use proxy fallback:', e);
    }
}

function getStreamWSUrl(cameraId) {
    const wsProtocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const host = window.location.hostname || '127.0.0.1';
    
    if (useDirectGo2rtc) {
        return `${wsProtocol}//${host}:1984/api/ws?src=cam_${cameraId}`;
    }
    
    // Fallback: proxy through FastAPI (works behind firewalls on the same page port)
    const wsHost = window.location.host || '127.0.0.1:8000';
    return `${wsProtocol}//${wsHost}/api/streams/ws?src=cam_${cameraId}`;
}


// Initialize Application
document.addEventListener('DOMContentLoaded', () => {
    // Ensure the video-rtc custom element is fully registered before initializing the application logic
    customElements.whenDefined('video-rtc').then(() => {
        initNavigation();
        initGridControls();
        initForms();
        initModal();
        initScanner();
        initAuth(); // Start auth flow
        
        // Register global refresh button handler
        const btnRefresh = document.getElementById('btn-refresh');
        if (btnRefresh) {
            btnRefresh.addEventListener('click', triggerManualRefresh);
        }
    });
});

// Check Backend Connection
async function checkBackendConnection() {
    const statusText = document.getElementById('backend-status-text');
    const indicator = document.querySelector('.sidebar-status .status-indicator');
    
    try {
        const response = await fetch(`${API_URL}/api/status`);
        if (response.ok) {
            state.backendConnected = true;
            statusText.textContent = "Online";
            indicator.className = "status-indicator online";
            return true;
        }
    } catch (e) {
        console.error("Backend offline: ", e);
    }
    
    state.backendConnected = false;
    statusText.textContent = "Erro de Conexão";
    indicator.className = "status-indicator offline";
    showToast("Não foi possível conectar ao servidor backend.", "danger");
    return false;
}

// Navigation Handling
function initNavigation() {
    const menuItems = document.querySelectorAll('.menu-item');
    const sections = document.querySelectorAll('.content-section');
    const pageTitle = document.getElementById('page-title');
    const pageSubtitle = document.getElementById('page-subtitle');
    
    const pageDetails = {
        dashboard: {
            title: "Painel de Monitoramento",
            subtitle: "Visão geral do ecossistema de segurança."
        },
        grid: {
            title: "Grade de Câmeras",
            subtitle: "Monitoramento em tempo real de fluxos ativos."
        },
        nvrs: {
            title: "Servidores & Configurações",
            subtitle: "Gerenciamento de NVRs Hikvision e importação de canais."
        },
        scanner: {
            title: "Descobrir Câmeras IP & NVRs",
            subtitle: "Escanear rede local para autodescoberta de dispositivos Hikvision."
        },
        users: {
            title: "Gerenciamento de Usuários",
            subtitle: "Controle de acesso e atribuição de empresas."
        }
    };
    
    menuItems.forEach(item => {
        item.addEventListener('click', (e) => {
            e.preventDefault();
            const targetId = item.getAttribute('href').substring(1);
            
            // Clean up running animations when leaving grid
            if (state.activePage === 'grid' && targetId !== 'grid') {
                stopAllCanvasAnimations();
            }
            
            state.activePage = targetId;
            
            // Update active menu item
            menuItems.forEach(mi => mi.classList.remove('active'));
            item.classList.add('active');
            
            // Update visible section
            sections.forEach(sec => {
                sec.classList.remove('active');
                if (sec.getAttribute('id') === `section-${targetId}`) {
                    sec.classList.add('active');
                }
            });
            
            // Update Page Titles
            if (pageDetails[targetId]) {
                pageTitle.textContent = pageDetails[targetId].title;
                pageSubtitle.textContent = pageDetails[targetId].subtitle;
            }
            
            // Load fresh data based on page
            if (targetId === 'dashboard') {
                fetchDashboardData();
            } else if (targetId === 'grid') {
                fetchCameras();
            } else if (targetId === 'nvrs') {
                fetchNVRs();
            } else if (targetId === 'scanner') {
                // Clear table when switching to scan tab fresh
                const tableBody = document.getElementById('scanner-table-body');
                if (tableBody) {
                    tableBody.innerHTML = `
                        <tr>
                            <td colspan="5" class="text-center text-muted" style="padding: 40px 0;">
                                Defina a faixa de IP à esquerda e clique em Iniciar para buscar dispositivos.
                            </td>
                        </tr>
                    `;
                }
            } else if (targetId === 'users') {
                fetchUsers();
            }
        });
    });
}

// Grid Layout and Pagination Controls
function initGridControls() {
    const gridBtns = document.querySelectorAll('.grid-btn');
    const searchInput = document.getElementById('camera-search-input');
    const btnPrev = document.getElementById('btn-prev-page');
    const btnNext = document.getElementById('btn-next-page');
    
    gridBtns.forEach(btn => {
        btn.addEventListener('click', () => {
            gridBtns.forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            
            const cols = parseInt(btn.getAttribute('data-cols'));
            state.gridCols = cols;
            
            // Update page size to match layout perfect grids
            // 2x2 = 4, 3x3 = 9, 4x4 = 16
            state.pageSize = cols * cols;
            state.currentPage = 1; // Reset to page 1
            
            // Update grid css class
            const container = document.getElementById('cameras-grid-container');
            container.className = `cameras-grid grid-cols-${cols}`;
            
            renderCamerasGrid();
        });
    });
    
    if (searchInput) {
        searchInput.addEventListener('input', (e) => {
            state.searchQuery = e.target.value.toLowerCase();
            state.currentPage = 1;
            renderCamerasGrid();
        });
    }
    
    const dashboardNvrFilter = document.getElementById('dashboard-nvr-filter');
    if (dashboardNvrFilter) {
        dashboardNvrFilter.addEventListener('change', (e) => {
            state.dashboardSelectedNvr = e.target.value;
            fetchDashboardData();
        });
    }

    const nvrFilterSelect = document.getElementById('nvr-filter-select');
    if (nvrFilterSelect) {
        nvrFilterSelect.addEventListener('change', (e) => {
            state.selectedNvr = e.target.value;
            state.currentPage = 1;
            renderCamerasGrid();
        });
    }
    
    if (btnPrev) {
        btnPrev.addEventListener('click', () => {
            if (state.currentPage > 1) {
                state.currentPage--;
                renderCamerasGrid();
            }
        });
    }
    
    if (btnNext) {
        btnNext.addEventListener('click', () => {
            const filteredCams = getFilteredCameras();
            const totalPages = Math.ceil(filteredCams.length / state.pageSize);
            if (state.currentPage < totalPages) {
                state.currentPage++;
                renderCamerasGrid();
            }
        });
    }
}

// Form Handlers
let editingNvrId = null;

function cancelNVREdit() {
    editingNvrId = null;
    const addNvrForm = document.getElementById('add-nvr-form');
    if (addNvrForm) {
        addNvrForm.reset();
    }
    
    const formTitle = document.getElementById('nvr-form-title');
    if (formTitle) formTitle.innerText = "Adicionar Novo NVR (Hikvision)";
    
    const submitText = document.getElementById('btn-submit-nvr-text');
    if (submitText) submitText.innerText = "Adicionar & Importar Câmeras";
    
    const cancelBtn = document.getElementById('btn-cancel-nvr-edit');
    if (cancelBtn) cancelBtn.style.display = 'none';
}

async function editNVR(nvrId) {
    try {
        const response = await fetch(`${API_URL}/api/nvrs/${nvrId}`);
        if (!response.ok) {
            showToast("Erro ao carregar detalhes do NVR.", "danger");
            return;
        }
        
        const nvr = await response.json();
        editingNvrId = nvrId;
        
        document.getElementById('nvr-name').value = nvr.name;
        document.getElementById('nvr-ip').value = nvr.ip;
        document.getElementById('nvr-port').value = nvr.port;
        document.getElementById('nvr-rtsp-port').value = nvr.rtsp_port;
        document.getElementById('nvr-username').value = nvr.username;
        document.getElementById('nvr-password').value = nvr.password;
        
        const formTitle = document.getElementById('nvr-form-title');
        if (formTitle) formTitle.innerText = `Editar NVR: ${nvr.name}`;
        
        const submitText = document.getElementById('btn-submit-nvr-text');
        if (submitText) submitText.innerText = "Salvar Alterações";
        
        const cancelBtn = document.getElementById('btn-cancel-nvr-edit');
        if (cancelBtn) cancelBtn.style.display = 'inline-flex';
        
        const formPanel = document.getElementById('nvr-form-title');
        if (formPanel) {
            formPanel.scrollIntoView({ behavior: 'smooth' });
        }
    } catch (err) {
        showToast("Erro ao carregar dados do NVR.", "danger");
    }
}

window.editNVR = editNVR;
window.cancelNVREdit = cancelNVREdit;

function initForms() {
    // 1. Alternador de Tipo de Dispositivo (Abas) no Formulário Unificado
    const btnTypeNvr = document.getElementById('form-type-nvr');
    const btnTypeStandalone = document.getElementById('form-type-standalone');
    const formNvr = document.getElementById('add-nvr-form');
    const formStandalone = document.getElementById('add-standalone-camera-form');
    
    if (btnTypeNvr && btnTypeStandalone && formNvr && formStandalone) {
        btnTypeNvr.addEventListener('click', () => {
            btnTypeNvr.classList.add('active');
            btnTypeStandalone.classList.remove('active');
            
            formNvr.style.display = 'block';
            formStandalone.style.display = 'none';
        });
        
        btnTypeStandalone.addEventListener('click', () => {
            btnTypeStandalone.classList.add('active');
            btnTypeNvr.classList.remove('active');
            
            formStandalone.style.display = 'block';
            formNvr.style.display = 'none';
        });
    }

    // 2. Auto-preenchimento de IP na URL RTSP de câmera avulsa
    const camIpInput = document.getElementById('cam-standalone-ip');
    const camRtspInput = document.getElementById('cam-standalone-rtsp');
    if (camIpInput && camRtspInput) {
        camIpInput.addEventListener('input', (e) => {
            const ip = e.target.value || 'IP';
            let currentUrl = camRtspInput.value;
            const regex = /(@)([^:\/]+)/;
            if (regex.test(currentUrl)) {
                camRtspInput.value = currentUrl.replace(regex, `$1${ip}`);
            } else {
                camRtspInput.value = `rtsp://admin:CODIGO_VERIFICACAO@${ip}:554/h264/ch1/main/av_stream`;
            }
        });
    }

    const addNvrForm = document.getElementById('add-nvr-form');
    if (addNvrForm) {
        addNvrForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            
            const btnSubmit = document.getElementById('btn-submit-nvr');
            const originalHtml = btnSubmit.innerHTML;
            btnSubmit.innerHTML = `<span class="spinner-icon spinning">⌛</span><span>Sincronizando...</span>`;
            btnSubmit.disabled = true;
            
            const nvrData = {
                name: document.getElementById('nvr-name').value,
                ip: document.getElementById('nvr-ip').value,
                port: parseInt(document.getElementById('nvr-port').value),
                rtsp_port: parseInt(document.getElementById('nvr-rtsp-port').value) || 554,
                username: document.getElementById('nvr-username').value,
                password: document.getElementById('nvr-password').value,
                company_id: parseInt(document.getElementById('nvr-company-id').value) || null
            };
            
            const isEditing = editingNvrId !== null;
            const url = isEditing ? `${API_URL}/api/nvrs/${editingNvrId}` : `${API_URL}/api/nvrs`;
            const method = isEditing ? 'PUT' : 'POST';
            
            try {
                const response = await fetch(url, {
                    method: method,
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(nvrData)
                });
                
                if (response.ok) {
                    if (isEditing) {
                        showToast("NVR atualizado com sucesso! Câmeras estão sendo sincronizadas.", "success");
                        cancelNVREdit();
                    } else {
                        showToast("NVR adicionado com sucesso! Câmeras estão sendo importadas.", "success");
                        addNvrForm.reset();
                    }
                    fetchNVRs();
                } else {
                    const err = await response.json();
                    showToast(`Erro: ${err.detail}`, "danger");
                }
            } catch (err) {
                showToast(isEditing ? "Erro de rede ao atualizar NVR." : "Erro de rede ao adicionar NVR.", "danger");
            } finally {
                btnSubmit.innerHTML = originalHtml;
                btnSubmit.disabled = false;
            }
        });
    }
    
    const cancelBtn = document.getElementById('btn-cancel-nvr-edit');
    if (cancelBtn) {
        cancelBtn.addEventListener('click', cancelNVREdit);
    }
    
    const editCamForm = document.getElementById('edit-camera-form');
    if (editCamForm) {
        editCamForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            
            if (!state.selectedCamera) return;
            
            const updatedData = {
                name: document.getElementById('edit-cam-name').value,
                group_name: document.getElementById('edit-cam-group').value
            };
            
            try {
                const response = await fetch(`${API_URL}/api/cameras/${state.selectedCamera.id}`, {
                    method: 'PUT',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(updatedData)
                });
                
                if (response.ok) {
                    showToast("Configurações da câmera salvas.", "success");
                    closeModal();
                    fetchCameras(); // Reload grid
                } else {
                    showToast("Erro ao salvar configurações da câmera.", "danger");
                }
            } catch (err) {
                showToast("Erro de rede ao salvar câmera.", "danger");
            }
        });
    }
    
    initStandaloneCameraForm();
}

function initStandaloneCameraForm() {
    const form = document.getElementById('add-standalone-camera-form');
    if (!form) return;
    
    form.addEventListener('submit', async (e) => {
        e.preventDefault();
        
        const name = document.getElementById('cam-standalone-name').value;
        const ip = document.getElementById('cam-standalone-ip').value;
        const streamUrl = document.getElementById('cam-standalone-rtsp').value;
        const groupName = document.getElementById('cam-standalone-group').value;
        const companyId = parseInt(document.getElementById('cam-standalone-company-id').value) || null;
        
        const btn = document.getElementById('btn-submit-standalone');
        btn.disabled = true;
        
        try {
            const response = await fetch(`${API_URL}/api/cameras/standalone`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ name, ip, stream_url: streamUrl, group_name: groupName, company_id: companyId })
            });
            
            if (response.ok) {
                showToast("Câmera avulsa adicionada com sucesso!", "success");
                form.reset();
                
                // Refresh data
                await fetchCameras();
                await fetchDashboardData();
                
                // Force a status check to query the camera right away
                fetch(`${API_URL}/api/refresh-status`, { method: 'POST' }).catch(() => {});
            } else {
                const err = await response.json();
                showToast(`Erro: ${err.detail || 'Não foi possível adicionar a câmera'}`, "danger");
            }
        } catch (err) {
            console.error(err);
            showToast("Erro de conexão ao adicionar câmera.", "danger");
        } finally {
            btn.disabled = false;
        }
    });
}

// Modal Handlers
function initModal() {
    const modal = document.getElementById('camera-detail-modal');
    const closeBtn = document.getElementById('btn-close-modal');
    const backdrop = modal.querySelector('.modal-backdrop');
    
    closeBtn.addEventListener('click', closeModal);
    backdrop.addEventListener('click', closeModal);
    
    // Fullscreen toggle button
    const fsBtn = document.getElementById('btn-toggle-fullscreen');
    if (fsBtn) fsBtn.addEventListener('click', toggleFullscreenModal);
    
    // ESC key to close modal
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && modal.classList.contains('active')) {
            closeModal();
        }
    });

    const toggleBtn = document.getElementById('btn-toggle-reference-photo');
    if (toggleBtn) {
        toggleBtn.addEventListener('click', () => {
            const entry = state.animationFrames['modal-view'];
            if (entry && typeof entry === 'object') {
                entry.showReference = !entry.showReference;
                const toggleText = document.getElementById('btn-toggle-reference-text');
                if (toggleText) {
                    toggleText.textContent = entry.showReference ? 'Ver Estática Ao Vivo' : 'Ver Imagem de Registro';
                }
            }
        });
    }
}

function openCameraModal(camera) {
    state.selectedCamera = camera;
    

    const modal = document.getElementById('camera-detail-modal');
    
    // Fill texts
    document.getElementById('modal-camera-name').textContent = camera.name;
    document.getElementById('info-cam-ip').textContent = camera.ip || 'DHCP';
    const nvrDisplay = camera.nvr_name ? ` (${camera.nvr_name})` : ' (Câmera Avulsa)';
    document.getElementById('info-cam-channel').textContent = `Canal ${camera.channel}${nvrDisplay}`;
    document.getElementById('info-cam-rtsp').textContent = camera.stream_url;
    
    // Set inputs
    document.getElementById('edit-cam-name').value = camera.name;
    document.getElementById('edit-cam-group').value = camera.group_name || 'Portarias & Acessos';
    
    // Set status badge
    const statusBadge = document.getElementById('modal-camera-status');
    statusBadge.textContent = camera.status.toUpperCase();
    statusBadge.className = `badge ${camera.status === 'online' ? 'text-success' : 'badge-danger-solid'}`;
    
    const overlayText = document.getElementById('player-overlay-text');
    const overlay = document.getElementById('modal-player-overlay');
    if (camera.status === 'online') {
        overlayText.textContent = "LIVE FEED (1080P MainStream)";
        overlay.style.color = "var(--neon-green)";
    } else {
        overlayText.textContent = "PERDA DE SINAL";
        overlay.style.color = "var(--neon-red)";
    }

    // Setup offline/reference UI elements
    const offlineContainer = document.getElementById('info-cam-offline-container');
    const offlineDuration = document.getElementById('info-cam-offline-duration');
    const toggleBtn = document.getElementById('btn-toggle-reference-photo');
    const toggleText = document.getElementById('btn-toggle-reference-text');
    
    if (camera.status === 'offline') {
        if (offlineContainer) offlineContainer.style.display = 'block';
        if (offlineDuration) {
            const duration = formatOfflineDurationDetailed(camera.offline_since);
            offlineDuration.textContent = `Inativa há ${duration}`;
        }
        if (toggleText) toggleText.textContent = 'Ver Imagem de Registro';
    } else {
        if (offlineContainer) offlineContainer.style.display = 'none';
    }
    
    // Show modal (compact mode by default)
    modal.classList.add('active');
    syncFullscreenIcons();
    
    // Start Modal Canvas CCTV Render loop (defer to allow layout to compute)
    requestAnimationFrame(() => {
        const canvas = document.getElementById('modal-live-canvas');
        startCCTVSimulation(canvas, camera, 'modal-view');
    });
}

function toggleFullscreenModal() {
    const modal = document.getElementById('camera-detail-modal');
    modal.classList.toggle('fullscreen');
    syncFullscreenIcons();
    
    // Re-trigger canvas resize after layout change
    requestAnimationFrame(() => {
        const canvas = document.getElementById('modal-live-canvas');
        if (canvas) {
            const rect = canvas.getBoundingClientRect();
            canvas.width = rect.width * (window.devicePixelRatio || 1) || 320;
            canvas.height = rect.height * (window.devicePixelRatio || 1) || 180;
        }
    });
}

function syncFullscreenIcons() {
    const modal = document.getElementById('camera-detail-modal');
    const isFS = modal.classList.contains('fullscreen');
    const iconMax = document.getElementById('icon-maximize');
    const iconMin = document.getElementById('icon-minimize');
    if (iconMax) iconMax.style.display = isFS ? 'none' : 'block';
    if (iconMin) iconMin.style.display = isFS ? 'block' : 'none';
}

function closeModal() {
    const modal = document.getElementById('camera-detail-modal');
    modal.classList.remove('active');
    modal.classList.remove('fullscreen');
    
    const videoPlayer = document.getElementById("modal-video-player");
    if (videoPlayer) {
        videoPlayer.src = "";
        if (typeof videoPlayer.ondisconnect === 'function') {
            videoPlayer.ondisconnect();
        }
        videoPlayer.style.display = 'none';
    }
    
    // Stop Modal Canvas Animation (handles both timer and RAF formats)
    const entry = state.animationFrames['modal-view'];
    if (entry) {
        if (typeof entry === 'object') {
            if (entry.drawTimer) {
                clearTimeout(entry.drawTimer);
                cancelAnimationFrame(entry.drawTimer);
            }
            if (entry.snapshotTimer) clearInterval(entry.snapshotTimer);
            if (entry.noiseTimer) clearInterval(entry.noiseTimer);
        } else {
            cancelAnimationFrame(entry);
        }
        delete state.animationFrames['modal-view'];
    }
    
    state.selectedCamera = null;
}

// Fetch Global Statistics & Dashboard Panels
async function fetchDashboardData() {
    try {
        let url = `${API_URL}/api/status`;
        if (state.selectedCompany && state.selectedCompany !== 'all') {
            url += `?company_id=${state.selectedCompany}`;
        }
        const response = await fetch(url);
        if (!response.ok) return;
        
        const data = await response.json();
        state.status = data;
        
        // Update stats cards
        document.getElementById('stat-total-cameras').textContent = data.total_cameras;
        document.getElementById('stat-online-cameras').textContent = data.online_cameras;
        document.getElementById('stat-offline-cameras').textContent = data.offline_cameras;
        document.getElementById('stat-online-percent').textContent = `${data.online_percentage}%`;
        document.getElementById('stat-total-nvrs').textContent = `${data.online_nvrs} / ${data.total_nvrs}`;
        
        // Render offline alerts list
        let filteredAlerts = data.alerts;
        if (state.dashboardSelectedNvr && state.dashboardSelectedNvr !== 'all') {
            filteredAlerts = data.alerts.filter(alert => String(alert.nvr_id) === String(state.dashboardSelectedNvr));
        }
        renderAlertsList(filteredAlerts);
    } catch (e) {
        console.error("Error fetching status: ", e);
    }
}

function formatOfflineDuration(sinceIso) {
    if (!sinceIso) return '';
    try {
        const since = new Date(sinceIso);
        const now = new Date();
        const diffMs = now - since;
        if (diffMs < 0) return 'Inativo';
        
        const diffMins = Math.floor(diffMs / 60000);
        if (diffMins < 1) return 'Queda recente';
        if (diffMins < 60) return `Há ${diffMins} min`;
        
        const diffHours = Math.floor(diffMins / 60);
        if (diffHours < 24) {
            const mins = diffMins % 60;
            return `Há ${diffHours}h ${mins}m`;
        }
        
        const diffDays = Math.floor(diffHours / 24);
        const hours = diffHours % 24;
        return `Há ${diffDays}d ${hours}h`;
    } catch (e) {
        return 'Inativo';
    }
}

function formatOfflineDurationDetailed(sinceIso) {
    if (!sinceIso) return 'tempo indeterminado';
    try {
        const since = new Date(sinceIso);
        const now = new Date();
        const diffMs = now - since;
        if (diffMs < 0) return 'tempo indeterminado';
        
        const diffMins = Math.floor(diffMs / 60000);
        if (diffMins < 1) return 'menos de 1 minuto';
        
        const mins = diffMins % 60;
        const diffHours = Math.floor(diffMins / 60);
        const hours = diffHours % 24;
        const diffDays = Math.floor(diffHours / 24);
        
        let parts = [];
        if (diffDays > 0) {
            parts.push(`${diffDays} ${diffDays === 1 ? 'dia' : 'dias'}`);
        }
        if (hours > 0) {
            parts.push(`${hours} ${hours === 1 ? 'hora' : 'horas'}`);
        }
        if (mins > 0 || parts.length === 0) {
            parts.push(`${mins} ${mins === 1 ? 'minuto' : 'minutos'}`);
        }
        
        return parts.join(', ');
    } catch (e) {
        return 'tempo indeterminado';
    }
}

function renderAlertsList(alerts) {
    const alertsList = document.getElementById('alerts-list');
    const badge = document.getElementById('alerts-count-badge');
    
    badge.textContent = alerts.length;
    
    if (alerts.length === 0) {
        alertsList.innerHTML = `
            <div class="empty-state">
                <svg viewBox="0 0 24 24" width="36" height="36" stroke="var(--neon-green)" stroke-width="1.5" fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path><polyline points="22 4 12 14.01 9 11.01"></polyline></svg>
                <p>Todas as câmeras estão online e operando normalmente.</p>
            </div>
        `;
        return;
    }
    
    // Group alerts by NVR Name
    const nvrGroups = {};
    alerts.forEach(alert => {
        const nvrKey = alert.nvr_name || 'Câmeras Individuais';
        if (!nvrGroups[nvrKey]) {
            nvrGroups[nvrKey] = [];
        }
        nvrGroups[nvrKey].push(alert);
    });
    
    let html = '';
    
    for (const [nvrName, groupAlerts] of Object.entries(nvrGroups)) {
        html += `
            <div class="alert-nvr-group">
                <div class="alert-nvr-group-header">
                    <svg viewBox="0 0 24 24" width="14" height="14" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="2" width="20" height="8" rx="2" ry="2"></rect><rect x="2" y="14" width="20" height="8" rx="2" ry="2"></rect><line x1="6" y1="6" x2="6.01" y2="6"></line><line x1="6" y1="18" x2="6.01" y2="18"></line></svg>
                    <span>${nvrName}</span>
                    <span style="margin-left: auto; font-size: 0.75rem; color: var(--text-muted); font-weight: 500;">
                        ${groupAlerts.length} ${groupAlerts.length === 1 ? 'câmera' : 'câmeras'} offline
                    </span>
                </div>
                <div class="alert-nvr-group-items">
        `;
        
        groupAlerts.forEach(alert => {
            const lastSeen = alert.last_checked ? new Date(alert.last_checked).toLocaleTimeString() : 'N/A';
            
            // Format offline duration if available
            let durationText = '';
            if (alert.offline_since) {
                durationText = formatOfflineDuration(alert.offline_since);
            }
            
            html += `
                <div class="alert-item" style="cursor: pointer;" onclick="openCameraDetails(${alert.id})">
                    <div class="alert-cam-info">
                        <span class="alert-title">${alert.name}</span>
                        <span class="alert-meta">
                            <span>IP: ${alert.ip}</span>
                            <span>•</span>
                            <span>Setor: ${alert.group_name || 'Geral'}</span>
                            <span>•</span>
                            <span>Canal: ${alert.channel}</span>
                        </span>
                    </div>
                    <div style="display: flex; flex-direction: column; align-items: flex-end; gap: 4px;">
                        <span class="badge ${alert.offline_since ? 'badge-danger-solid' : 'badge-danger'}" style="font-size: 0.7rem; padding: 4px 8px;">
                            ${durationText || 'OFFLINE'}
                        </span>
                        <span style="font-size: 0.7rem; color: var(--text-muted);">Queda às ${lastSeen}</span>
                    </div>
                </div>
            `;
        });
        
        html += `
                </div>
            </div>
        `;
    }
    
    alertsList.innerHTML = html;
}

function populateNVRFilter(nvrs) {
    const select = document.getElementById('nvr-filter-select');
    const dashboardSelect = document.getElementById('dashboard-nvr-filter');
    
    if (select) {
        const currentVal = select.value;
        select.innerHTML = `<option value="all">Todos os NVRs</option><option value="none">Nenhum (Pausar Vídeos)</option>`;
        nvrs.forEach(nvr => {
            const option = document.createElement('option');
            option.value = nvr.id;
            option.textContent = nvr.name;
            select.appendChild(option);
        });
        if ([...select.options].some(o => o.value === currentVal)) {
            select.value = currentVal;
        } else {
            state.selectedNvr = 'all';
            select.value = 'all';
        }
    }
    
    if (dashboardSelect) {
        const currentVal = dashboardSelect.value;
        dashboardSelect.innerHTML = `<option value="all">Todos os NVRs</option><option value="none">Nenhum (Não Filtrar)</option>`;
        nvrs.forEach(nvr => {
            const option = document.createElement('option');
            option.value = nvr.id;
            option.textContent = nvr.name;
            dashboardSelect.appendChild(option);
        });
        if ([...dashboardSelect.options].some(o => o.value === currentVal)) {
            dashboardSelect.value = currentVal;
        } else {
            state.dashboardSelectedNvr = 'all';
            dashboardSelect.value = 'all';
        }
    }
}

// Fetch and Manage NVR Configurations
async function fetchNVRs() {
    try {
        const response = await fetch(`${API_URL}/api/nvrs`);
        if (!response.ok) return;
        
        const nvrs = await response.json();
        state.nvrs = nvrs;
        
        populateNVRFilter(nvrs);
        
        // Populate NVR dashboard health panel
        renderNVRHealthPanel(nvrs);
        
        // Populate NVR settings table
        renderNVRsTable(nvrs);
    } catch (e) {
        console.error("Error fetching NVRs: ", e);
    }
}

function renderNVRHealthPanel(nvrs) {
    const list = document.getElementById('dashboard-nvrs-list');
    if (!list) return;
    
    if (nvrs.length === 0) {
        list.innerHTML = `
            <div class="empty-state">
                <p class="text-muted">Nenhum NVR cadastrado no sistema.</p>
            </div>
        `;
        return;
    }
    
    let html = '';
    nvrs.forEach(nvr => {
        const isOnline = nvr.status === 'online';
        const statusClass = isOnline ? 'online' : 'offline';
        const healthStatus = isOnline ? 'ESTÁVEL' : 'OFFLINE';
        const lastChecked = nvr.last_checked ? new Date(nvr.last_checked).toLocaleTimeString() : 'Nunca';
        
        html += `
            <div class="nvr-status-card ${statusClass}">
                <div class="nvr-info-group">
                    <div class="nvr-icon-container">
                        <svg viewBox="0 0 24 24" width="20" height="20" stroke="currentColor" stroke-width="2.5" fill="none" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="2" width="20" height="8" rx="2" ry="2"></rect><rect x="2" y="14" width="20" height="8" rx="2" ry="2"></rect><line x1="6" y1="6" x2="6.01" y2="6"></line><line x1="6" y1="18" x2="6.01" y2="18"></line></svg>
                    </div>
                        <span class="nvr-meta">
                            <span class="nvr-title">${nvr.name}</span>
                            <span class="nvr-ip">IP: ${nvr.ip} | HTTP: ${nvr.port} | RTSP: ${nvr.rtsp_port}</span>
                        </span>
                </div>
                <div class="nvr-stat-details">
                    <span class="nvr-health-status ${isOnline ? 'text-success' : 'text-danger'}">${healthStatus}</span>
                    <span class="nvr-health-desc">Checado às ${lastChecked}</span>
                </div>
            </div>
        `;
    });
    list.innerHTML = html;
}

function renderNVRsTable(nvrs) {
    const tableBody = document.getElementById('nvrs-table-body');
    if (!tableBody) return;
    
    if (nvrs.length === 0) {
        tableBody.innerHTML = `
            <tr>
                <td colspan="6" class="text-center text-muted">Nenhum NVR cadastrado. Utilize o formulário ao lado para adicionar.</td>
            </tr>
        `;
        return;
    }
    
    let html = '';
    nvrs.forEach(nvr => {
        const isOnline = nvr.status === 'online';
        const lastChecked = nvr.last_checked ? new Date(nvr.last_checked).toLocaleString() : 'N/A';
        // Get number of cameras on this NVR
        const count = state.cameras.filter(c => c.nvr_id === nvr.id).length;
        
        html += `
            <tr>
                <td><strong>${nvr.name}</strong></td>
                <td class="code-font">${nvr.ip}:${nvr.port} <span style="opacity: 0.5; font-size: 0.85em;">(RTSP: ${nvr.rtsp_port})</span></td>
                <td>
                    <span class="badge ${isOnline ? 'text-success bg-green-tint' : 'badge-danger-solid'}">
                        ${nvr.status.toUpperCase()}
                    </span>
                </td>
                <td><span class="badge bg-blue-tint text-primary">${count} Câmeras</span></td>
                <td><span class="text-muted">${lastChecked}</span></td>
                <td>
                    <div style="display: flex; gap: 8px;">
                        <button class="btn btn-secondary btn-sm" onclick="syncNVR(${nvr.id})" title="Sincronizar Canais">
                            <svg viewBox="0 0 24 24" width="12" height="12" stroke="currentColor" stroke-width="2.5" fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="M21.5 2v6h-6M21.34 15.57a10 10 0 1 1-.57-8.38l5.67-5.67"></path></svg>
                        </button>
                        <button class="btn btn-secondary btn-sm" onclick="editNVR(${nvr.id})" title="Editar Configurações">
                            <svg viewBox="0 0 24 24" width="12" height="12" stroke="currentColor" stroke-width="2.5" fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path><path d="M18.5 2.5a2.121 2.121 0 1 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path></svg>
                        </button>
                        <button class="btn btn-secondary btn-sm text-danger" onclick="deleteNVR(${nvr.id})" title="Remover NVR">
                            <svg viewBox="0 0 24 24" width="12" height="12" stroke="currentColor" stroke-width="2.5" fill="none" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg>
                        </button>
                    </div>
                </td>
            </tr>
        `;
    });
    tableBody.innerHTML = html;
}

async function syncNVR(id) {
    try {
        const response = await fetch(`${API_URL}/api/nvrs/${id}/sync`, { method: 'POST' });
        if (response.ok) {
            showToast("Sincronização iniciada em segundo plano. Aguarde...", "info");
            setTimeout(() => {
                fetchCameras();
                fetchNVRs();
                fetchDashboardData();
            }, 3000);
        } else {
            showToast("Falha ao iniciar sincronização.", "danger");
        }
    } catch (e) {
        showToast("Erro de rede.", "danger");
    }
}

async function deleteNVR(id) {
    if (!confirm("Tem certeza que deseja excluir este NVR? Todas as câmeras associadas a ele também serão removidas.")) return;
    
    try {
        const response = await fetch(`${API_URL}/api/nvrs/${id}`, { method: 'DELETE' });
        if (response.ok) {
            showToast("NVR removido com sucesso.", "success");
            fetchNVRs();
            fetchCameras();
            fetchDashboardData();
        } else {
            showToast("Erro ao remover NVR.", "danger");
        }
    } catch (e) {
        showToast("Erro de rede.", "danger");
    }
}

// Fetch Cameras
async function fetchCameras() {
    try {
        let url = `${API_URL}/api/cameras`;
        if (state.selectedCompany && state.selectedCompany !== 'all') {
            url += `?company_id=${state.selectedCompany}`;
        }
        const response = await fetch(url);
        if (!response.ok) return;
        
        const cameras = await response.json();
        state.cameras = cameras;
        
        // Fetch groups
        const groupsRes = await fetch(`${API_URL}/api/groups`);
        if (groupsRes.ok) {
            const groups = await groupsRes.json();
            state.groups = ['Todos', ...groups];
            renderGroupTabs();
        }
        
        if (state.activePage === 'grid') {
            renderCamerasGrid();
        }
    } catch (e) {
        console.error("Error fetching cameras: ", e);
    }
}

function renderGroupTabs() {
    const tabsContainer = document.getElementById('group-filter-tabs');
    if (!tabsContainer) return;
    
    let html = `<button class="tab-btn ${state.selectedGroup === 'all' ? 'active' : ''}" data-group="all">Todos</button>`;
    
    // Sort groups alphabetically
    const sortedGroups = state.groups.filter(g => g !== 'Todos').sort();
    
    sortedGroups.forEach(g => {
        html += `<button class="tab-btn ${state.selectedGroup === g ? 'active' : ''}" data-group="${g}">${g}</button>`;
    });
    
    tabsContainer.innerHTML = html;
    
    // Register tab switch handlers
    const tabs = tabsContainer.querySelectorAll('.tab-btn');
    tabs.forEach(tab => {
        tab.addEventListener('click', () => {
            tabs.forEach(t => t.classList.remove('active'));
            tab.classList.add('active');
            
            state.selectedGroup = tab.getAttribute('data-group');
            state.currentPage = 1;
            renderCamerasGrid();
        });
    });
}

function getFilteredCameras() {
    return state.cameras.filter(cam => {
        // Group filter
        const matchesGroup = state.selectedGroup === 'all' || cam.group_name === state.selectedGroup;
        
        // NVR filter
        const matchesNvr = state.selectedNvr === 'all' || cam.nvr_id == state.selectedNvr;
        
        // Search query filter
        const matchesSearch = cam.name.toLowerCase().includes(state.searchQuery) || 
                              (cam.ip && cam.ip.includes(state.searchQuery)) ||
                              (cam.nvr_name && cam.nvr_name.toLowerCase().includes(state.searchQuery));
                              
        return matchesGroup && matchesSearch && matchesNvr;
    });
}

// Render Cameras Grid (With Paging to avoid performance death of 210 canvases)
function renderCamerasGrid() {
    const container = document.getElementById('cameras-grid-container');
    const statusText = document.getElementById('grid-status-count');
    
    if (!container) return;
    
    stopAllCanvasAnimations(); // Clear previous page animations
    
    const filtered = getFilteredCameras();
    const totalCount = filtered.length;
    const totalPages = Math.ceil(totalCount / state.pageSize) || 1;
    
    // Clamp current page
    if (state.currentPage > totalPages) state.currentPage = totalPages;
    if (state.currentPage < 1) state.currentPage = 1;
    
    const startIdx = (state.currentPage - 1) * state.pageSize;
    const endIdx = Math.min(startIdx + state.pageSize, totalCount);
    const visibleCams = filtered.slice(startIdx, endIdx);
    
    // Update pagination indicators
    document.getElementById('page-indicator').textContent = `Pág. ${state.currentPage} de ${totalPages}`;
    document.getElementById('btn-prev-page').disabled = state.currentPage === 1;
    document.getElementById('btn-next-page').disabled = state.currentPage === totalPages;
    
    statusText.textContent = `Mostrando ${startIdx + 1}-${endIdx} de ${totalCount} câmeras`;
    
    if (visibleCams.length === 0) {
        container.innerHTML = `
            <div class="empty-state" style="grid-column: 1 / -1; padding: 80px 0;">
                <svg viewBox="0 0 24 24" width="48" height="48" stroke="var(--text-muted)" stroke-width="1.5" fill="none" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><line x1="15" y1="9" x2="9" y2="15"></line><line x1="9" y1="9" x2="15" y2="15"></line></svg>
                <p>Nenhuma câmera encontrada correspondente aos critérios.</p>
            </div>
        `;
        return;
    }
    
    let html = '';
    visibleCams.forEach(cam => {
        const isOnline = cam.status === 'online';
        const groupLabel = cam.group_name ? `<span class="cam-badge-group">${cam.group_name}</span>` : '';
        
        html += `
            <div class="camera-card" id="cam-card-${cam.id}" onclick="openCameraDetails(${cam.id})">
                <div class="player-container">
                    <canvas class="player-canvas" id="canvas-cam-${cam.id}"></canvas>
                    <video-rtc id="video-cam-${cam.id}" autoplay muted playsinline style="position: absolute; width: 1px; height: 1px; opacity: 0.001; pointer-events: none;"></video-rtc>
                    <div class="camera-card-overlay">
                        ${isOnline ? '<div class="cam-badge-rec"><span></span>REC</div>' : ''}
                        ${groupLabel}
                    </div>
                </div>
                
                <div class="camera-info">
                    <div class="cam-details">
                        <span class="cam-title" title="${cam.name}">${cam.name}</span>
                        <span class="cam-meta">Ch ${cam.channel.toString().padStart(2, '0')} • IP: ${cam.ip || 'N/A'}${cam.company_name ? ' • ' + cam.company_name : ''}</span>
                    </div>

                    <div class="cam-status-marker ${isOnline ? 'online' : 'offline'}">
                        <span class="cam-status-dot"></span>
                        <span>${isOnline ? 'ON' : 'OFF'}</span>
                    </div>
                </div>
            </div>
        `;
    });
    
    container.innerHTML = html;
    
    // Start simulation loop for all visible canvases
    visibleCams.forEach(cam => {
        const canvas = document.getElementById(`canvas-cam-${cam.id}`);
        if (canvas) {
            startCCTVSimulation(canvas, cam, cam.id);
        }
    });
}

function openCameraDetails(camId) {
    const camera = state.cameras.find(c => c.id === camId);
    if (camera) {
        openCameraModal(camera);
    }
}

// Stop all running animations
function stopAllCanvasAnimations() {
    // Manually disconnect all video-rtc streams currently in the DOM to prevent connection leaks
    const players = document.querySelectorAll('video-rtc');
    players.forEach(player => {
        player.src = "";
        if (typeof player.ondisconnect === 'function') {
            player.ondisconnect();
        }
    });

    Object.keys(state.animationFrames).forEach(key => {
        const entry = state.animationFrames[key];
        if (entry && typeof entry === 'object') {
            // drawTimer can be either setTimeout ID or requestAnimationFrame ID
            // Cancel both to be safe
            if (entry.drawTimer) {
                clearTimeout(entry.drawTimer);
                cancelAnimationFrame(entry.drawTimer);
            }
            if (entry.snapshotTimer) clearInterval(entry.snapshotTimer);
            if (entry.noiseTimer) clearInterval(entry.noiseTimer);
        } else {
            // Legacy format: requestAnimationFrame ID
            cancelAnimationFrame(entry);
        }
        delete state.animationFrames[key];
    });
}

// Trigger Manual status scan
async function triggerManualRefresh() {
    const btn = document.getElementById('btn-refresh');
    const icon = btn.querySelector('.spinner-icon');
    
    icon.classList.add('spinning');
    btn.disabled = true;
    
    try {
        const response = await fetch(`${API_URL}/api/refresh-status`, { method: 'POST' });
        if (response.ok) {
            showToast("Varredura manual de câmeras iniciada.", "info");
            setTimeout(async () => {
                await fetchDashboardData();
                await fetchCameras();
                await fetchNVRs();
                icon.classList.remove('spinning');
                btn.disabled = false;
                showToast("Status das câmeras atualizado.", "success");
            }, 3000);
        } else {
            showToast("Falha ao varrer câmeras.", "danger");
            icon.classList.remove('spinning');
            btn.disabled = false;
        }
    } catch (e) {
        showToast("Erro de rede.", "danger");
        icon.classList.remove('spinning');
        btn.disabled = false;
    }
}

// CCTV SIMULATION DRAW LOOPS (Performance-optimized version)
function startCCTVSimulation(canvas, camera, animationKey) {
    const ctx = canvas.getContext('2d');
    
    // Set internal resolution based on canvas size
    const resizeCanvas = () => {
        const rect = canvas.getBoundingClientRect();
        canvas.width = rect.width * (window.devicePixelRatio || 1) || 320;
        canvas.height = rect.height * (window.devicePixelRatio || 1) || 180;
    };
    resizeCanvas();
    const isOnline = camera.status === 'online';
    let frameCount = 0;
    let stopped = false;
    
    // Fetch video player element (keeps reference to custom element wrapper)
    let videoPlayer = null;
    const isSimulated = !camera.ip || camera.ip.startsWith("192.168.2.");
    
    if (isOnline && !isSimulated) {
        if (animationKey === 'modal-view') {
            videoPlayer = document.getElementById("modal-video-player");
        } else {
            videoPlayer = document.getElementById(`video-cam-${camera.id}`);
        }
        
        if (videoPlayer) {
            const streamUrl = getStreamWSUrl(camera.id);
            // Must assign directly to JS property .src so the custom element setter is invoked
            videoPlayer.src = streamUrl;
            // Enable multi-mode fallback: WebRTC (lowest latency) → MSE → MP4
            videoPlayer.setAttribute("mode", "webrtc,mse,mp4");
            videoPlayer.style.display = 'block';
        }
    }
    
    // --- Snapshot loading (for online cameras) ---
    let realImage = null;
    let imageLoaded = false;
    // Snapshot refresh: 15 seconds for grid, 5 seconds for modal (more interactive)
    const snapshotInterval = (animationKey === 'modal-view') ? 5000 : 15000;
    let snapshotTimer = null;
    
    const loadRealSnapshot = () => {
        if (!isOnline || stopped) return;
        const img = new Image();
        img.onload = () => {
            realImage = img;
            imageLoaded = true;
        };
        img.onerror = () => {
            imageLoaded = false;
        };
        img.src = `${API_URL}/api/cameras/${camera.id}/snapshot?t=${Date.now()}`;
    };
    
    if (isOnline) {
        loadRealSnapshot();
        // Set up periodic snapshot refresh
        snapshotTimer = setInterval(loadRealSnapshot, snapshotInterval);
    }
    
    // --- Load reference image for offline cameras ---
    let referenceImage = null;
    let referenceLoaded = false;
    if (!isOnline && animationKey === 'modal-view') {
        const refImg = new Image();
        refImg.onload = () => {
            referenceImage = refImg;
            referenceLoaded = true;
            const toggleBtn = document.getElementById('btn-toggle-reference-photo');
            if (toggleBtn) {
                toggleBtn.style.display = 'flex';
            }
        };
        refImg.onerror = () => {
            referenceLoaded = false;
            const toggleBtn = document.getElementById('btn-toggle-reference-photo');
            if (toggleBtn) {
                toggleBtn.style.display = 'none';
            }
        };
        refImg.src = `${API_URL}/api/cameras/${camera.id}/reference`;
    }
    
    // --- Pre-generate static noise buffer for offline cameras ---
    let staticNoiseBuffer = null;
    if (!isOnline) {
        // Generate noise once at current canvas size
        const generateNoise = () => {
            const w = canvas.width;
            const h = canvas.height;
            const imgData = ctx.createImageData(w, h);
            const data = imgData.data;
            for (let i = 0; i < data.length; i += 4) {
                const color = Math.random() * 65 + 15;
                data[i] = color;
                data[i+1] = color;
                data[i+2] = color;
                data[i+3] = 255;
            }
            staticNoiseBuffer = imgData;
        };
        generateNoise();
        
        // Regenerate noise buffer every 2 seconds for variation
        const noiseRefreshTimer = setInterval(() => {
            if (stopped) { clearInterval(noiseRefreshTimer); return; }
            const w = canvas.width;
            const h = canvas.height;
            const imgData = ctx.createImageData(w, h);
            const data = imgData.data;
            for (let i = 0; i < data.length; i += 4) {
                const color = Math.random() * 65 + 15;
                data[i] = color;
                data[i+1] = color;
                data[i+2] = color;
                data[i+3] = 255;
            }
            staticNoiseBuffer = imgData;
        }, 2000);
        
        // Store the noise refresh timer for cleanup
        setTimeout(() => {
            const entry = state.animationFrames[animationKey];
            if (entry && typeof entry === 'object') {
                entry.noiseTimer = noiseRefreshTimer;
            }
        }, 0);
    }
    
    // Simulated surveillance bounding boxes (fallback for online cameras without snapshot)
    const wireframeObjects = [];
    const seed = camera.id * 15;
    const objectCount = 3 + (seed % 3);
    for (let o = 0; o < objectCount; o++) {
        wireframeObjects.push({
            x: 10 + ((seed + o * 35) % 80),
            y: 30 + ((seed + o * 22) % 50),
            w: 8 + ((seed + o * 11) % 15),
            h: 15 + ((seed + o * 7) % 25),
            type: o % 2 === 0 ? 'PERSON' : 'CAR',
            confidence: 0.75 + ((seed + o * 13) % 20) / 100,
            speed: 0.05 + (o * 0.02)
        });
    }
    
    // Frame rate control: offline=3fps, snapshot-only=2fps
    // When WebRTC video is active, we use requestAnimationFrame for fluid 60fps
    // Modal view always uses RAF for maximum fluidity
    const isModal = (animationKey === 'modal-view');
    const slowFps = isOnline ? 2 : 3;
    const slowDelay = Math.round(1000 / slowFps);
    let useRAF = isModal; // Modal always starts with RAF for fluid experience
    
    const drawFrame = () => {
        if (stopped) return;
        
        if (animationKey === 'modal-view' && typeof isReplayMode !== 'undefined' && isReplayMode) {
            state.animationFrames[animationKey].drawTimer = setTimeout(drawFrame, slowDelay);
            return;
        }
        
        const w = canvas.width;
        const h = canvas.height;
        
        ctx.fillStyle = '#030408';
        ctx.fillRect(0, 0, w, h);
        
        if (isOnline) {
            let videoDrawn = false;
            // Dynamically resolve internal video element inside custom element
            let internalVideo = null;
            if (videoPlayer) {
                if (videoPlayer.tagName === 'VIDEO-RTC') {
                    internalVideo = videoPlayer.querySelector('video');
                } else if (videoPlayer.tagName === 'VIDEO') {
                    internalVideo = videoPlayer;
                }
            }

            // Draw real-time WebRTC/MSE feed if available
            if (internalVideo && internalVideo.readyState >= 2) {
                try {
                    ctx.drawImage(internalVideo, 0, 0, w, h);
                    videoDrawn = true;
                    // Very subtle darkening for CCTV aesthetic
                    ctx.fillStyle = 'rgba(0, 0, 0, 0.05)';
                    ctx.fillRect(0, 0, w, h);
                    
                    // Switch to requestAnimationFrame for fluid video
                    if (!useRAF) {
                        useRAF = true;
                    }
                } catch (e) {
                    videoDrawn = false;
                }
            }
            
            if (!videoDrawn) {
                // No active video — revert to slow timer mode
                if (useRAF) {
                    useRAF = false;
                }
                
                if (imageLoaded && realImage) {
                    // Draw snapshot
                    ctx.drawImage(realImage, 0, 0, w, h);
                    
                    // Light overlay for CCTV look
                    ctx.fillStyle = 'rgba(0, 0, 0, 0.15)';
                    ctx.fillRect(0, 0, w, h);
                } else {
                    // Fallback: simulated wireframe room
                    ctx.strokeStyle = '#152238';
                    ctx.lineWidth = 1.5;
                    
                    ctx.beginPath();
                    ctx.moveTo(0, 0); ctx.lineTo(w * 0.25, h * 0.25);
                    ctx.lineTo(w * 0.75, h * 0.25); ctx.lineTo(w, 0);
                    ctx.moveTo(w * 0.25, h * 0.25); ctx.lineTo(w * 0.25, h * 0.75);
                    ctx.moveTo(w * 0.75, h * 0.25); ctx.lineTo(w * 0.75, h * 0.75);
                    ctx.moveTo(0, h); ctx.lineTo(w * 0.25, h * 0.75);
                    ctx.lineTo(w * 0.75, h * 0.75); ctx.lineTo(w, h);
                    ctx.stroke();
                    
                    ctx.strokeStyle = '#0d1624';
                    ctx.lineWidth = 1;
                    ctx.beginPath();
                    for (let grid = 1; grid < 10; grid++) {
                        let factor = grid / 10;
                        ctx.moveTo(w * 0.25 + (w * 0.5 * factor), h * 0.75);
                        ctx.lineTo(w * factor, h);
                    }
                    ctx.stroke();
                    
                    // Simulated AI Bounding Boxes
                    frameCount++;
                    wireframeObjects.forEach(obj => {
                        let movement = Math.sin(frameCount * obj.speed * 0.05) * 20;
                        let drawX = (w * (obj.x + movement) / 100);
                        let drawY = (h * obj.y / 100);
                        let drawW = (w * obj.w / 100);
                        let drawH = (h * obj.h / 100);
                        
                        ctx.strokeStyle = 'rgba(0, 194, 255, 0.4)';
                        ctx.lineWidth = 1.5;
                        ctx.strokeRect(drawX, drawY, drawW, drawH);
                        
                        ctx.fillStyle = 'rgba(0, 194, 255, 0.7)';
                        ctx.font = `${Math.max(8, h * 0.045)}px monospace`;
                        ctx.fillText(`${obj.type} ${(obj.confidence).toFixed(2)}`, drawX, drawY - 4);
                    });
                    
                    ctx.fillStyle = 'rgba(0, 194, 255, 0.8)';
                    ctx.font = `bold ${Math.max(8, h * 0.045)}px monospace`;
                    ctx.fillText("CONECTANDO LIVE FEED...", w * 0.1, h * 0.5);
                }
            }
            
            // Draw overlays on every frame (avoids flickering)
            // Subtle scanlines (lightweight - no per-pixel loop)
            ctx.fillStyle = 'rgba(255, 255, 255, 0.015)';
            for (let line = 0; line < h; line += 4) {
                ctx.fillRect(0, line, w, 1);
            }
            
            // CCTV Meta Info overlays
            ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
            const textSize = Math.max(9, h * 0.05);
            ctx.font = `${textSize}px monospace`;
            
            ctx.fillText(camera.name.toUpperCase(), w * 0.04, h * 0.93);
            ctx.fillText(`CH: ${camera.channel.toString().padStart(2, '0')}`, w * 0.04, h * 0.12);
            ctx.fillText(`FPS: 25`, w * 0.82, h * 0.12);
            
            // Clock
            const now = new Date();
            const dateStr = now.toLocaleDateString('pt-BR').replace(/\//g, '-');
            const timeStr = now.toLocaleTimeString('pt-BR') + '.' + now.getMilliseconds().toString().substring(0, 2).padStart(2, '0');
            ctx.fillText(`${dateStr} ${timeStr}`, w * 0.50, h * 0.93);
            
        } else {
            // --- OFFLINE ---
            const frameState = state.animationFrames[animationKey];
            const showReference = frameState && frameState.showReference;
            
            if (showReference && referenceLoaded && referenceImage) {
                // Draw the cached registration photo
                ctx.drawImage(referenceImage, 0, 0, w, h);
                
                // Add a red semi-transparent overlay warning it's a reference image
                ctx.fillStyle = 'rgba(239, 68, 68, 0.15)';
                ctx.fillRect(0, 0, w, h);
                
                // Render border decoration
                ctx.strokeStyle = 'rgba(239, 68, 68, 0.4)';
                ctx.lineWidth = 4;
                ctx.strokeRect(0, 0, w, h);
                
                ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
                ctx.font = `bold ${Math.max(9, h * 0.05)}px monospace`;
                ctx.fillText("FOTO DE REGISTRO HISTORICA", w * 0.04, h * 0.12);
                
                // Draw last active timestamp
                if (camera.last_checked) {
                    const lastActive = new Date(camera.last_checked).toLocaleString('pt-BR');
                    ctx.font = `${Math.max(8, h * 0.045)}px monospace`;
                    ctx.fillText(`ULTIMO REGISTRO: ${lastActive}`, w * 0.04, h * 0.19);
                }
            } else {
                // Draw pre-generated static noise
                if (staticNoiseBuffer && staticNoiseBuffer.width === w && staticNoiseBuffer.height === h) {
                    ctx.putImageData(staticNoiseBuffer, 0, 0);
                } else {
                    // Size mismatch, fill with dark gray
                    ctx.fillStyle = '#0a0a0a';
                    ctx.fillRect(0, 0, w, h);
                }
                
                // Scrolling line effect
                frameCount++;
                ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
                ctx.lineWidth = 3;
                ctx.beginPath();
                let noiseY = (frameCount * 5) % h;
                ctx.moveTo(0, noiseY);
                ctx.lineTo(w, noiseY);
                ctx.stroke();
                
                // Alert Text Overlay
                ctx.fillStyle = 'rgba(239, 68, 68, 0.85)';
                const errSize = Math.max(10, h * 0.06);
                ctx.font = `bold ${errSize}px var(--font-sans)`;
                ctx.textAlign = 'center';
                ctx.fillText("PERDA DE SINAL", w / 2, h / 2 - 5);
                
                ctx.fillStyle = 'rgba(255, 255, 255, 0.5)';
                ctx.font = `${Math.max(8, h * 0.045)}px monospace`;
                if (referenceLoaded) {
                    ctx.fillText("CLIQUE EM 'VER IMAGEM DE REGISTRO' PARA DIAGNOSTICO", w / 2, h / 2 + 15);
                } else {
                    ctx.fillText("RTSP TIMEOUT / DISCONNECTED", w / 2, h / 2 + 15);
                }
                ctx.textAlign = 'left';
            }
        }
        
        // Schedule next frame: fluid RAF for video, slow timer for everything else
        const entry = state.animationFrames[animationKey];
        if (entry && typeof entry === 'object') {
            if (useRAF) {
                entry.drawTimer = requestAnimationFrame(drawFrame);
            } else {
                entry.drawTimer = setTimeout(drawFrame, slowDelay);
            }
        }
    };
    
    // Store animation entry with both timers for proper cleanup
    state.animationFrames[animationKey] = {
        drawTimer: setTimeout(drawFrame, 0),
        snapshotTimer: snapshotTimer,
        showReference: false
    };
    
    // Handle container resizing
    if (window.ResizeObserver) {
        const ro = new ResizeObserver(() => {
            const entry = state.animationFrames[animationKey];
            if (entry) {
                resizeCanvas();
                // Regenerate noise buffer on resize for offline cameras
                if (!isOnline) {
                    const w = canvas.width;
                    const h = canvas.height;
                    const imgData = ctx.createImageData(w, h);
                    const data = imgData.data;
                    for (let i = 0; i < data.length; i += 4) {
                        const color = Math.random() * 65 + 15;
                        data[i] = color;
                        data[i+1] = color;
                        data[i+2] = color;
                        data[i+3] = 255;
                    }
                    staticNoiseBuffer = imgData;
                }
            }
        });
        ro.observe(canvas);
    }
}

// Global Toast utility
function showToast(message, type = 'info') {
    const container = document.getElementById('toast-container');
    if (!container) return;
    
    const toast = document.createElement('div');
    toast.className = `toast toast-${type}`;
    toast.textContent = message;
    
    container.appendChild(toast);
    
    // Auto-remove toast after 4.5 seconds
    setTimeout(() => {
        toast.style.opacity = '0';
        toast.style.transform = 'translateY(10px)';
        toast.style.transition = 'all 0.4s';
        setTimeout(() => toast.remove(), 400);
    }, 4500);
}

// Expose helper functions globally for HTML calls
window.syncNVR = syncNVR;
window.deleteNVR = deleteNVR;
window.openCameraDetails = openCameraDetails;

function initScanner() {
    const scanForm = document.getElementById('network-scan-form');
    if (!scanForm) return;

    scanForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        
        const btnScan = document.getElementById('btn-start-scan');
        const startIp = document.getElementById('scan-start-ip').value;
        const endIp = document.getElementById('scan-end-ip').value;
        const port = parseInt(document.getElementById('scan-port').value) || 80;
        const username = document.getElementById('scan-username').value;
        const password = document.getElementById('scan-password').value;

        // Visual loading state
        const originalText = btnScan.innerHTML;
        btnScan.innerHTML = `<span class="spinner-icon spinning">⌛</span> Escaneando...`;
        btnScan.disabled = true;

        // Progress elements
        const progressContainer = document.getElementById('scan-progress-container');
        const progressBar = document.getElementById('scan-progress-bar');
        const progressText = document.getElementById('scan-progress-text');
        const progressPercent = document.getElementById('scan-progress-percent');
        const statsBadge = document.getElementById('scan-stats-badge');
        const tableBody = document.getElementById('scanner-table-body');

        // Reset and show progress
        progressBar.style.width = '0%';
        progressPercent.textContent = '0%';
        progressText.textContent = 'Iniciando varredura rápida...';
        progressContainer.style.display = 'block';
        statsBadge.style.display = 'none';

        tableBody.innerHTML = `
            <tr>
                <td colspan="5" class="text-center text-muted" style="padding: 40px 0;">
                    <span class="spinner-icon spinning" style="font-size: 1.5em; display: block; margin-bottom: 10px;">⌛</span>
                    Varrendo a faixa de IPs de forma concorrente... Por favor, aguarde alguns segundos.
                </td>
            </tr>
        `;

        // Simulate progress bar over 2.5 seconds (the approximate backend scan speed)
        let percent = 0;
        const progressInterval = setInterval(() => {
            percent += 4;
            if (percent > 95) percent = 95; // Wait at 95% for actual backend response
            progressBar.style.width = `${percent}%`;
            progressPercent.textContent = `${percent}%`;
            progressText.textContent = `Acessando e testando portas... (${percent}%)`;
        }, 100);

        try {
            const response = await fetch(`${API_URL}/api/scan-network`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    start_ip: startIp,
                    end_ip: endIp,
                    port: port,
                    username: username,
                    password: password
                })
            });

            clearInterval(progressInterval);

            if (response.ok) {
                // Complete progress bar
                progressBar.style.width = '100%';
                progressPercent.textContent = '100%';
                progressText.textContent = 'Varredura concluída!';

                const devices = await response.json();
                renderScannerResults(devices, username, password, port);
            } else {
                const err = await response.json();
                showToast(`Erro de Scanner: ${err.detail}`, 'danger');
                tableBody.innerHTML = `
                    <tr>
                        <td colspan="5" class="text-center text-danger" style="padding: 40px 0;">
                            Falha na varredura: ${err.detail}
                        </td>
                    </tr>
                `;
            }
        } catch (err) {
            clearInterval(progressInterval);
            showToast('Erro de rede ao escanear.', 'danger');
            tableBody.innerHTML = `
                <tr>
                    <td colspan="5" class="text-center text-danger" style="padding: 40px 0;">
                        Erro de conexão com o servidor.
                    </td>
                </tr>
            `;
        } finally {
            btnScan.innerHTML = originalText;
            btnScan.disabled = false;
            // Hide progress container after 4 seconds
            setTimeout(() => {
                progressContainer.style.display = 'none';
            }, 4000);
        }
    });
}

function renderScannerResults(devices, defaultUser, defaultPass, defaultPort) {
    const tableBody = document.getElementById('scanner-table-body');
    const statsBadge = document.getElementById('scan-stats-badge');

    statsBadge.textContent = `${devices.length} Encontrados`;
    statsBadge.style.display = 'inline-block';

    if (devices.length === 0) {
        tableBody.innerHTML = `
            <tr>
                <td colspan="5" class="text-center text-muted" style="padding: 40px 0;">
                    Nenhum dispositivo com porta aberta encontrado na faixa de IPs testada.
                </td>
            </tr>
        `;
        return;
    }

    let html = '';
    devices.forEach((dev) => {
        let statusBadgeClass = 'badge-danger-solid';
        let statusText = 'Inacessível / Bloqueado';
        let modelBadgeClass = 'bg-blue-tint text-primary';
        
        if (dev.status === 'online') {
            statusBadgeClass = 'text-success bg-green-tint';
            statusText = 'Acesso Liberado';
        } else if (dev.status === 'unauthorized') {
            statusBadgeClass = 'badge-warning-solid';
            statusText = 'Acesso Negado (Autenticação)';
        } else if (dev.status === 'rtsp_detected') {
            statusBadgeClass = 'text-success bg-green-tint';
            statusText = 'RTSP Ativo (Porta 554)';
            modelBadgeClass = 'bg-green-tint text-success';
        } else if (dev.status === 'unknown') {
            statusBadgeClass = 'badge-secondary';
            statusText = 'Desconhecido';
        }

        // Action buttons (Dynamic based on device type detection)
        let actionButtons = '';
        if (dev.status === 'rtsp_detected') {
            // RTSP Camera: Suggest standalone camera as primary
            actionButtons = `
                <div style="display: flex; gap: 8px;">
                    <button class="btn btn-primary btn-sm" onclick="fillAddStandaloneForm('${dev.ip}')" style="background: #10b981; border-color: #10b981;">+ Câmera Avulsa</button>
                    <button class="btn btn-secondary btn-sm" onclick="fillAddNVRForm('${dev.ip}', ${defaultPort}, '${defaultUser}')">+ NVR</button>
                </div>
            `;
        } else if (dev.status === 'online') {
            // Hikvision online: Suggest NVR as primary
            actionButtons = `
                <div style="display: flex; gap: 8px;">
                    <button class="btn btn-primary btn-sm" onclick="addScannedDevice('${dev.ip}', ${defaultPort}, '${defaultUser}', '${defaultPass}')">+ Importar NVR</button>
                    <button class="btn btn-secondary btn-sm" onclick="fillAddStandaloneForm('${dev.ip}')">+ Câmera</button>
                </div>
            `;
        } else if (dev.status === 'unauthorized') {
            // Hikvision locked: Suggest NVR setup
            actionButtons = `
                <div style="display: flex; gap: 8px;">
                    <button class="btn btn-primary btn-sm" onclick="fillAddNVRForm('${dev.ip}', ${defaultPort}, '${defaultUser}')">Configurar NVR</button>
                    <button class="btn btn-secondary btn-sm" onclick="fillAddStandaloneForm('${dev.ip}')">+ Câmera</button>
                </div>
            `;
        } else {
            // Unknown device: Show both options
            actionButtons = `
                <div style="display: flex; gap: 8px;">
                    <button class="btn btn-secondary btn-sm" onclick="fillAddStandaloneForm('${dev.ip}')">+ Câmera</button>
                    <button class="btn btn-secondary btn-sm" onclick="fillAddNVRForm('${dev.ip}', ${defaultPort}, '${defaultUser}')">+ NVR</button>
                </div>
            `;
        }

        html += `
            <tr>
                <td><strong class="code-font">${dev.ip}</strong></td>
                <td><span class="badge ${modelBadgeClass}">${dev.model}</span></td>
                <td><span class="badge ${statusBadgeClass}">${statusText}</span></td>
                <td class="text-muted" style="font-size: 0.9em;">${dev.message}</td>
                <td>${actionButtons}</td>
            </tr>
        `;
    });

    tableBody.innerHTML = html;
}

async function addScannedDevice(ip, port, username, password) {
    try {
        const name = `NVR Descoberto (${ip})`;
        showToast(`Adicionando dispositivo em ${ip}...`, 'info');
        
        const response = await fetch(`${API_URL}/api/nvrs`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                name: name,
                ip: ip,
                port: port,
                rtsp_port: 554,
                username: username,
                password: password
            })
        });

        if (response.ok) {
            showToast(`NVR ${ip} cadastrado com sucesso! Câmeras estão sendo importadas.`, 'success');
            fetchNVRs();
            fetchCameras();
            fetchDashboardData();
        } else {
            const err = await response.json();
            showToast(`Erro ao adicionar: ${err.detail}`, 'danger');
        }
    } catch (e) {
        showToast('Erro de rede ao adicionar dispositivo.', 'danger');
    }
}

function fillAddNVRForm(ip, port, username) {
    // Navigate to NVR config tab
    const nvrsMenuLink = document.getElementById('menu-nvrs');
    if (nvrsMenuLink) {
        nvrsMenuLink.click();
    }
    
    // Fill form fields
    document.getElementById('nvr-name').value = `NVR ${ip}`;
    document.getElementById('nvr-ip').value = ip;
    document.getElementById('nvr-port').value = port;
    document.getElementById('nvr-username').value = username;
    document.getElementById('nvr-password').value = '';
    
    // Focus password field
    document.getElementById('nvr-password').focus();
    showToast(`Formulário preenchido para ${ip}. Por favor, digite a senha.`, 'info');
}

function fillAddStandaloneForm(ip) {
    const nvrsMenuLink = document.getElementById('menu-nvrs');
    if (nvrsMenuLink) {
        nvrsMenuLink.click();
    }
    
    // Switch unified form tab to Standalone
    const btnTypeStandalone = document.getElementById('form-type-standalone');
    if (btnTypeStandalone) {
        btnTypeStandalone.click();
    }
    
    // Fill standalone form fields
    document.getElementById('cam-standalone-name').value = `Câmera ${ip}`;
    document.getElementById('cam-standalone-ip').value = ip;
    document.getElementById('cam-standalone-rtsp').value = `rtsp://admin:CODIGO_VERIFICACAO@${ip}:554/h264/ch1/main/av_stream`;
    
    // Focus verification code placeholder in URL field
    const rtspInput = document.getElementById('cam-standalone-rtsp');
    if (rtspInput) {
        rtspInput.focus();
        rtspInput.setSelectionRange(13, 31); // Highlight CODIGO_VERIFICACAO
    }
    showToast(`Formulário de Câmera preenchido para ${ip}. Por favor, insira o código de verificação.`, 'info');
}

// Expose discovery helper functions globally
window.addScannedDevice = addScannedDevice;
window.fillAddNVRForm = fillAddNVRForm;
window.fillAddStandaloneForm = fillAddStandaloneForm;

// --- Auth, Multi-Company & Permissions Logic ---

function initAuth() {
    const savedUser = localStorage.getItem('fundi_vision_user');
    if (savedUser) {
        try {
            state.user = JSON.parse(savedUser);
            const overlay = document.getElementById('login-overlay');
            if (overlay) overlay.style.display = 'none';
            setupUserSession();
            return;
        } catch (e) {
            localStorage.removeItem('fundi_vision_user');
        }
    }
    
    document.getElementById('login-overlay').style.display = 'flex';
    
    const loginForm = document.getElementById('login-form');
    if (loginForm) {
        loginForm.onsubmit = async (e) => {
            e.preventDefault();
            const username = document.getElementById('login-username').value;
            const password = document.getElementById('login-password').value;
            
            try {
                const res = await originalFetch(`${API_URL}/api/auth/login`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ username, password })
                });
                
                if (res.ok) {
                    const userData = await res.json();
                    state.user = userData;
                    localStorage.setItem('fundi_vision_user', JSON.stringify(userData));
                    
                    showToast(`Bem-vindo, ${userData.username}!`, "success");
                    document.getElementById('login-overlay').style.display = 'none';
                    
                    document.getElementById('login-username').value = '';
                    document.getElementById('login-password').value = '';
                    
                    setupUserSession();
                } else {
                    const err = await res.json();
                    showToast(err.detail || "Usuário ou senha incorretos", "danger");
                }
            } catch (err) {
                console.error(err);
                showToast("Erro ao conectar no servidor", "danger");
            }
        };
    }
}

async function setupUserSession() {
    document.getElementById('user-display-name').textContent = state.user.username;
    
    const roleLabels = {
        'superuser': 'Super Usuário',
        'admin': 'Administrador',
        'director': 'Diretor',
        'operator': 'Porteiro'
    };
    document.getElementById('user-display-role').textContent = roleLabels[state.user.role] || state.user.role;
    
    const logoutBtn = document.getElementById('btn-logout');
    if (logoutBtn) {
        logoutBtn.onclick = () => {
            stopAllCanvasAnimations();
            localStorage.removeItem('fundi_vision_user');
            state.user = null;
            
            if (state.refreshIntervalId) {
                clearInterval(state.refreshIntervalId);
                state.refreshIntervalId = null;
            }
            
            document.getElementById('sidebar-company-container').style.display = 'none';
            document.getElementById('panel-admin-users').style.display = 'none';
            
            initAuth();
        };
    }
    
    const menuDashboard = document.getElementById('menu-dashboard');
    const menuNvrs = document.getElementById('menu-nvrs');
    const menuScanner = document.getElementById('menu-scanner');
    const menuUsers = document.getElementById('menu-users');
    const companySelectContainer = document.getElementById('sidebar-company-container');
    
    let allowedScreens = ['grid'];
    if (state.user.allowed_screens) {
        allowedScreens = state.user.allowed_screens.split(',');
    } else {
        // Fallback for cached sessions before allowed_screens was added
        if (state.user.role === 'admin' || state.user.role === 'superuser') {
            allowedScreens = ['dashboard', 'grid', 'nvrs', 'scanner', 'users'];
        }
    }
    
    if (menuDashboard) menuDashboard.style.display = allowedScreens.includes('dashboard') ? 'flex' : 'none';
    if (menuNvrs) menuNvrs.style.display = allowedScreens.includes('nvrs') ? 'flex' : 'none';
    if (menuScanner) menuScanner.style.display = allowedScreens.includes('scanner') ? 'flex' : 'none';
    if (menuUsers) menuUsers.style.display = allowedScreens.includes('users') ? 'flex' : 'none';
    
    const menuGrid = document.getElementById('menu-grid');
    if (menuGrid) menuGrid.style.display = allowedScreens.includes('grid') ? 'flex' : 'none';

    // Company filter is only available for Admins/Superusers
    const selectCompany = document.getElementById('select-active-company');
    if (state.user.role === 'superuser' || state.user.role === 'admin') {
        if (companySelectContainer) companySelectContainer.style.display = 'block';
        if (selectCompany) selectCompany.disabled = false;
        await loadCompaniesSelect();
    } else {
        if (companySelectContainer) companySelectContainer.style.display = 'none';
        state.selectedCompany = 'all';
    }

    // Always fetch users and init forms if they have 'users' permission
    if (allowedScreens.includes('users')) {
        const adminPanel = document.getElementById('panel-admin-users');
        if (adminPanel) adminPanel.style.display = 'block';
        fetchUsers();
        initAdminUsersForm();
        initPermissionsModal();
    }

    // Default redirect logic
    if (allowedScreens.includes('dashboard')) {
        if (menuDashboard) menuDashboard.click();
    } else if (allowedScreens.includes('grid')) {
        if (menuGrid) menuGrid.click();
    } else {
        // Fallback to first available
        if (allowedScreens.length > 0) {
            const firstMenu = document.getElementById(`menu-${allowedScreens[0]}`);
            if (firstMenu) firstMenu.click();
        }
    }
    
    if (state.refreshIntervalId) {
        clearInterval(state.refreshIntervalId);
    }
    
    checkBackendConnection().then(async () => {
        await fetchStreamConfig();
        fetchDashboardData();
        fetchCameras();
        fetchNVRs();
        
        state.refreshIntervalId = setInterval(() => {
            if (state.activePage === 'dashboard') {
                fetchDashboardData();
            } else if (state.activePage === 'nvrs' && allowedScreens.includes('nvrs')) {
                fetchNVRs();
            } else if (state.activePage === 'users' && allowedScreens.includes('users')) {
                fetchUsers();
            }
        }, 5000);
    });
}

async function loadCompaniesSelect() {
    const selectCompany = document.getElementById('select-active-company');
    if (!selectCompany) return;
    
    try {
        const res = await fetch(`${API_URL}/api/companies`);
        if (res.ok) {
            const list = await res.json();
            let html = '<option value="all">Todas as Empresas</option>';
            list.forEach(c => {
                const selected = state.selectedCompany === c.id.toString() ? 'selected' : '';
                html += `<option value="${c.id}" ${selected}>${c.name}</option>`;
            });
            selectCompany.innerHTML = html;
            
            selectCompany.onchange = (e) => {
                state.selectedCompany = e.target.value;
                state.currentPage = 1;
                fetchCameras();
                fetchDashboardData();
            };
            
                        const userCompanySelect = document.getElementById('user-company');
            if (userCompanySelect) {
                let uHtml = '<option value="">Nenhuma / Acesso Geral (Admin/Diretor Corp.)</option>';
                list.forEach(c => {
                    uHtml += `<option value="${c.id}">${c.name}</option>`;
                });
                userCompanySelect.innerHTML = uHtml;
            }
            
            const nvrCompany = document.getElementById('nvr-company-id');
            const camCompany = document.getElementById('cam-standalone-company-id');
            const filterCompany = document.getElementById('company-filter-select');
            
            let companyOptions = '<option value="">Selecione uma Empresa</option>';
            list.forEach(c => {
                companyOptions += `<option value="${c.id}">${c.name}</option>`;
            });
            
            if (nvrCompany) nvrCompany.innerHTML = companyOptions;
            if (camCompany) camCompany.innerHTML = companyOptions;
            
            if (filterCompany) {
                let filterOptions = '<option value="all">Todas as Empresas</option>';
                list.forEach(c => {
                    filterOptions += `<option value="${c.id}">${c.name}</option>`;
                });
                filterCompany.innerHTML = filterOptions;
                
                filterCompany.addEventListener('change', (e) => {
                    state.selectedCompanyFilter = e.target.value;
                    state.currentPage = 1;
                    renderCamerasGrid();
                });
            }
        }
    } catch (e) {
        console.error("Error loading companies: ", e);
    }
}

async function fetchUsers() {
    const tbody = document.getElementById('users-table-body');
    if (!tbody) return;
    
    try {
        const res = await fetch(`${API_URL}/api/users`);
        if (res.ok) {
            const list = await res.json();
            if (list.length === 0) {
                tbody.innerHTML = '<tr><td colspan="4" style="text-align: center; color: var(--text-muted); padding: 20px;">Nenhum usuário cadastrado.</td></tr>';
                return;
            }
            
            const roleLabels = {
                'superuser': 'Super Usuário',
                'admin': 'Administrador',
                'director': 'Diretor',
                'operator': 'Porteiro'
            };
            
            let html = '';
            list.forEach(u => {
                const companyLabel = u.company_name || '<span style="color: var(--text-muted);">Geral / Corporativo</span>';
                
                const permButton = u.role !== 'superuser' 
                    ? `<button class="btn btn-icon-only" onclick="openPermissionsModal(${u.id}, '${u.username}')" title="Editar Permissões" style="background: rgba(0, 168, 204, 0.1); color: #00a8cc; border: none; padding: 6px; border-radius: 4px; cursor: pointer; margin-right: 8px;">
                           <svg viewBox="0 0 24 24" width="14" height="14" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect><path d="M7 11V7a5 5 0 0 1 10 0v4"></path></svg>
                       </button>` 
                    : '';
                    
                const resetPwdButton = `<button class="btn btn-icon-only" onclick="resetUserPassword(${u.id}, '${u.username}')" title="Redefinir Senha" style="background: rgba(245, 158, 11, 0.1); color: #f59e0b; border: none; padding: 6px; border-radius: 4px; cursor: pointer; margin-right: 8px;">
                           <svg viewBox="0 0 24 24" width="14" height="14" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4"></path></svg>
                       </button>`;

                const deleteButton = u.id === state.user.id
                    ? `<span style="font-size: 0.75rem; color: var(--text-muted); padding-right: 8px;">(Você)</span>`
                    : `<button class="btn btn-icon-only" onclick="deleteUser(${u.id})" title="Excluir Usuário" style="background: rgba(239, 68, 68, 0.1); color: #ef4444; border: none; padding: 6px; border-radius: 4px; cursor: pointer;">
                           <svg viewBox="0 0 24 24" width="14" height="14" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path><line x1="10" y1="11" x2="10" y2="17"></line><line x1="14" y1="11" x2="14" y2="17"></line></svg>
                       </button>`;
                
                html += `
                    <tr>
                        <td><strong style="color: var(--text-primary); font-size: 0.85rem;">${u.username}</strong></td>
                        <td><span class="badge" style="font-size: 0.7rem; padding: 4px 8px; background: rgba(255,255,255,0.05); border-radius: 4px;">${roleLabels[u.role] || u.role}</span></td>
                        <td>${companyLabel}</td>
                        <td style="text-align: right; white-space: nowrap; vertical-align: middle;">
                            ${permButton}
                            ${resetPwdButton}
                            ${deleteButton}
                        </td>
                    </tr>
                `;
            });
            tbody.innerHTML = html;
        }
    } catch (e) {
        console.error("Error loading users: ", e);
    }
}

function initAdminUsersForm() {
    const form = document.getElementById('add-user-form');
    if (!form) return;
    
    // Fetch cameras for new user form
    const newCamerasList = document.getElementById('new-user-cameras-list');
    if (newCamerasList) {
        fetch(`${API_URL}/api/cameras`).then(r => r.json()).then(cams => {
            if (!cams || cams.length === 0) {
                newCamerasList.innerHTML = '<span style="color: var(--text-muted); font-size: 0.85rem;">Nenhuma câmera cadastrada.</span>';
                return;
            }
            let html = '';
            cams.forEach(cam => {
                const nvrText = cam.nvr_name ? ` [${cam.nvr_name}]` : ' [Avulsa]';
                html += `
                    <label style="display: flex; align-items: center; gap: 8px; cursor: pointer; font-size: 0.85rem; color: var(--text-primary);">
                        <input type="checkbox" value="${cam.id}" style="accent-color: var(--neon-blue);">
                        <span>${cam.name} <span style="color: var(--text-muted); font-size: 0.75rem;">${nvrText}</span></span>
                    </label>
                `;
            });
            newCamerasList.innerHTML = html;
        }).catch(err => {
            newCamerasList.innerHTML = '<span style="color: var(--neon-red); font-size: 0.85rem;">Erro ao carregar câmeras.</span>';
        });
    }
    
    form.onsubmit = async (e) => {
        e.preventDefault();
        
        const username = document.getElementById('user-username').value;
        const password = document.getElementById('user-password').value;
        const role = 'user'; // Default role for all newly created users
        const companyId = null; // No longer used
        
        const btn = form.querySelector('button[type="submit"]');
        btn.disabled = true;
        
        const screenCBs = document.querySelectorAll('input[name="new_user_screens"]:checked');
        const allowed_screens = Array.from(screenCBs).map(cb => cb.value).join(',');
        
        const camCBs = document.querySelectorAll('#new-user-cameras-list input[type="checkbox"]:checked');
        const camera_ids = Array.from(camCBs).map(cb => parseInt(cb.value));
        
        try {
            const res = await fetch(`${API_URL}/api/users`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ 
                    username, password, role, company_id: companyId,
                    allowed_screens, camera_ids
                })
            });
            
            if (res.ok) {
                showToast("Usuário adicionado com sucesso!", "success");
                form.reset();
                fetchUsers();
            } else {
                const err = await res.json();
                showToast(`Erro: ${err.detail || 'Não foi possível cadastrar usuário'}`, "danger");
            }
        } catch (err) {
            console.error(err);
            showToast("Erro de rede.", "danger");
        } finally {
            btn.disabled = false;
        }
    };
}

async function deleteUser(userId) {
    if (!confirm("Tem certeza de que deseja excluir este usuário?")) return;
    
    try {
        const res = await fetch(`${API_URL}/api/users/${userId}`, {
            method: 'DELETE'
        });
        
        if (res.ok) {
            showToast("Usuário excluído.", "success");
            fetchUsers();
        } else {
            const err = await res.json();
            showToast(err.detail || "Erro ao excluir usuário.", "danger");
        }
    } catch (e) {
        console.error(e);
        showToast("Erro de rede.", "danger");
    }
}

window.resetUserPassword = async function(userId, username) {
    const newPassword = prompt(`Digite a nova senha para o usuário ${username}:`);
    if (!newPassword || newPassword.trim() === '') return;
    
    try {
        const res = await fetch(`${API_URL}/api/users/${userId}/password`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ password: newPassword.trim() })
        });
        if (res.ok) {
            showToast("Senha atualizada com sucesso!", "success");
        } else {
            const err = await res.json();
            showToast(err.detail || "Erro ao redefinir senha.", "danger");
        }
    } catch (e) {
        console.error(e);
        showToast("Erro de conexão.", "danger");
    }
};

let currentEditingPermissionsUserId = null;

function initPermissionsModal() {
    const btnCancel = document.getElementById('btn-cancel-permissions');
    const btnClose = document.getElementById('btn-close-permissions');
    const btnSave = document.getElementById('btn-save-permissions');
    
    if (btnCancel) btnCancel.onclick = closePermissionsModal;
    if (btnClose) btnClose.onclick = closePermissionsModal;
    
    if (btnSave) {
        btnSave.onclick = async () => {
            if (!currentEditingPermissionsUserId) return;
            
            const checkboxes = document.querySelectorAll('#permissions-cameras-list input[type="checkbox"]:checked');
            const cameraIds = Array.from(checkboxes).map(cb => parseInt(cb.value));
            
            const screenCBs = document.querySelectorAll('input[name="edit_user_screens"]:checked');
            const allowedScreens = Array.from(screenCBs).map(cb => cb.value).join(',');
            
            btnSave.disabled = true;
            try {
                const res = await fetch(`${API_URL}/api/users/${currentEditingPermissionsUserId}/permissions`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ camera_ids: cameraIds, allowed_screens: allowedScreens })
                });
                
                if (res.ok) {
                    showToast("Permissões salvas com sucesso!", "success");
                    closePermissionsModal();
                } else {
                    showToast("Erro ao salvar permissões.", "danger");
                }
            } catch (err) {
                console.error(err);
                showToast("Erro de conexão.", "danger");
            } finally {
                btnSave.disabled = false;
            }
        };
    }
}

async function openPermissionsModal(userId, username) {
    currentEditingPermissionsUserId = userId;
    document.getElementById('permissions-modal-title').textContent = `Permissões: ${username}`;
    
    const listContainer = document.getElementById('permissions-cameras-list');
    listContainer.innerHTML = '<div style="grid-column: 1/-1; text-align: center; color: var(--text-muted); padding: 20px;">⌛ Carregando câmeras...</div>';
    
    document.getElementById('user-permissions-modal').style.display = 'flex';
    
    try {
        const camsRes = await fetch(`${API_URL}/api/cameras`);
        const allowedRes = await fetch(`${API_URL}/api/users/${userId}/permissions`);
        
        if (camsRes.ok && allowedRes.ok) {
            const allCams = await camsRes.json();
            const allowedData = await allowedRes.json();
            const allowedCameraIds = allowedData.camera_ids || [];
            const allowedScreensStr = allowedData.allowed_screens || '';
            const allowedScreensArr = allowedScreensStr.split(',');
            
            const screenCBs = document.querySelectorAll('input[name="edit_user_screens"]');
            screenCBs.forEach(cb => {
                cb.checked = allowedScreensArr.includes(cb.value);
            });
            
            if (allCams.length === 0) {
                listContainer.innerHTML = '<div style="grid-column: 1/-1; text-align: center; color: var(--text-muted); padding: 20px;">Nenhuma câmera cadastrada no sistema.</div>';
                return;
            }
            
            let html = '';
            allCams.forEach(cam => {
                const isChecked = allowedCameraIds.includes(cam.id) ? 'checked' : '';
                const nvrText = cam.nvr_name ? ` [${cam.nvr_name}]` : ' [Avulsa]';
                html += `
                    <label style="display: flex; align-items: center; gap: 8px; padding: 10px; background: rgba(255,255,255,0.02); border: 1px solid rgba(255,255,255,0.04); border-radius: 6px; cursor: pointer; user-select: none; font-size: 0.8rem; color: var(--text-primary); transition: background 0.2s;">
                        <input type="checkbox" value="${cam.id}" ${isChecked} style="cursor: pointer; accent-color: var(--neon-blue);">
                        <span style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap; text-align: left;" title="${cam.name}${nvrText}">
                            ${cam.name}<span style="color: var(--text-muted); font-size: 0.7rem;">${nvrText}</span>
                        </span>
                    </label>
                `;
            });
            listContainer.innerHTML = html;
        } else {
            listContainer.innerHTML = '<div style="grid-column: 1/-1; text-align: center; color: var(--neon-red); padding: 20px;">Erro ao carregar dados.</div>';
        }
    } catch (err) {
        console.error(err);
        listContainer.innerHTML = '<div style="grid-column: 1/-1; text-align: center; color: var(--neon-red); padding: 20px;">Erro de conexão.</div>';
    }
}

function closePermissionsModal() {
    document.getElementById('user-permissions-modal').style.display = 'none';
    currentEditingPermissionsUserId = null;
}

// Expose multi-company functions globally
window.openPermissionsModal = openPermissionsModal;
window.deleteUser = deleteUser;
