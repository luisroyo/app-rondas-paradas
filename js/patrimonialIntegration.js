// Integração com o sistema Patrimonial IA (https://patrimonial-ia.onrender.com)

const PATRIMONIAL_DEFAULT_URL = "https://patrimonial-ia.onrender.com";

function obterPatrimonialUrl() {
    const salva = localStorage.getItem('patrimonial_url');
    const url = (salva && salva.trim() !== '') ? salva.trim() : PATRIMONIAL_DEFAULT_URL;
    return url.replace(/\/+$/, '');
}

function atualizarStatusPatrimonialUI() {
    const statusEl = document.getElementById('patrimonial-status-login');
    if (!statusEl) return;

    const token = localStorage.getItem('patrimonial_token');
    const userStr = localStorage.getItem('patrimonial_user');
    if (token && userStr) {
        try {
            const user = JSON.parse(userStr);
            statusEl.innerText = `🟢 Conectado como: ${user.username || user.email || 'Usuário'}`;
            statusEl.style.color = '#0f9d58';
            return;
        } catch (e) { /* ignore */ }
    }
    statusEl.innerText = '⚪ Não conectado (faça login abaixo para enviar rondas)';
    statusEl.style.color = 'var(--cor-texto-mutado)';
}

async function loginPatrimonialIA() {
    const emailEl = document.getElementById('config-patrimonial-email');
    const senhaEl = document.getElementById('config-patrimonial-senha');
    const urlEl = document.getElementById('config-patrimonial-url');

    const email = emailEl ? emailEl.value.trim() : '';
    const password = senhaEl ? senhaEl.value : '';
    const baseUrl = (urlEl && urlEl.value.trim()) ? urlEl.value.trim().replace(/\/+$/, '') : obterPatrimonialUrl();

    if (!email || !password) {
        alert('Informe o e-mail e a senha do Patrimonial IA.');
        return;
    }

    localStorage.setItem('patrimonial_url', baseUrl);

    try {
        const res = await fetch(`${baseUrl}/api/auth/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email, password })
        });

        const data = await res.json().catch(() => ({}));
        const tokenRecebido = data.access_token || data.token || (data.data && (data.data.access_token || data.data.token));

        if (!res.ok || !tokenRecebido) {
            alert(`❌ Falha no login (${res.status}): ${data.message || data.error || 'Token não retornado pela API.'}`);
            return;
        }

        localStorage.setItem('patrimonial_token', tokenRecebido);
        localStorage.setItem('patrimonial_user', JSON.stringify(data.user || (data.data && data.data.user) || { email }));
        if (senhaEl) senhaEl.value = '';
        atualizarStatusPatrimonialUI();
        alert(`✅ Conectado ao Patrimonial IA como ${(data.user && data.user.username) || email}!`);
    } catch (err) {
        console.error('Erro no login Patrimonial IA:', err);
        alert('❌ Erro de conexão ao tentar logar no Patrimonial IA. O servidor no Render pode estar iniciando — tente novamente em alguns segundos.');
    }
}

function normalizarNomeCondominio(nome) {
    return (nome || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/\b(condominio|residencial|associacao)\b/g, '')
        .replace(/[^a-z0-9]/g, '');
}

async function enviarRondasPatrimonial(silencioso = false) {
    const registrosRonda = registros.filter(r => r.modo === 'ronda');
    if (registrosRonda.length === 0) {
        if (!silencioso) alert('Não há registros de Rondas na fila atual para enviar.');
        return '';
    }

    const token = localStorage.getItem('patrimonial_token');
    if (!token) {
        if (!silencioso) {
            alert('Faça login no Patrimonial IA nas Configurações (⚙️) antes de enviar.');
            if (typeof abrirModalConfig === 'function') abrirModalConfig();
        }
        return '';
    }

    const baseUrl = obterPatrimonialUrl();
    const btn = document.getElementById('btn-enviar-patrimonial');
    if (btn) {
        btn.disabled = true;
        btn.innerHTML = 'Enviando Rondas... ⏳';
    }

    try {
        // 1. Buscar lista de condomínios do Patrimonial IA para mapear nome -> id
        let condData = null;
        const endpointsCond = ['/api/rondas/condominios', '/api/condominios', '/api/dashboard/condominios'];
        let ultimoStatus = 0;

        for (const ep of endpointsCond) {
            const condRes = await fetch(`${baseUrl}${ep}`, {
                headers: { 'Authorization': `Bearer ${token}` }
            });

            if (condRes.status === 401) {
                localStorage.removeItem('patrimonial_token');
                atualizarStatusPatrimonialUI();
                const msgExp = '⚠️ Sua sessão no Patrimonial IA expirou. Faça login novamente nas Configurações (⚙️).';
                if (!silencioso) {
                    alert(msgExp);
                    if (typeof abrirModalConfig === 'function') abrirModalConfig();
                }
                return msgExp;
            }

            ultimoStatus = condRes.status;
            if (condRes.ok) {
                condData = await condRes.json();
                break;
            }
        }

        if (!condData) {
            throw new Error(`Erro ao buscar condomínios (${ultimoStatus})`);
        }

        const listaApi = condData.condominios || condData.data || [];
        const mapaCondominios = {};
        listaApi.forEach(c => {
            mapaCondominios[normalizarNomeCondominio(c.nome)] = c.id;
        });

        // 2. Agrupar registros de ronda por condomínio
        const porCondominio = {};
        registrosRonda.forEach(r => {
            if (!porCondominio[r.condominio]) porCondominio[r.condominio] = [];
            porCondominio[r.condominio].push(r);
        });

        const dataRelatorio = typeof obterDataRelatorio === 'function' ? obterDataRelatorio() : new Date();
        const dataISO = typeof formatarDataISO === 'function'
            ? formatarDataISO(dataRelatorio)
            : dataRelatorio.toISOString().split('T')[0];

        const turno = document.getElementById('turno').value || '';
        const isNoturno = turno.includes('Noturno');
        const dataPlantao = `${dataISO}T${isNoturno ? '18:00:00' : '06:00:00'}`;
        const escalaPlantao = isNoturno ? '18h às 06h' : '06h às 18h';
        const supervisor = document.getElementById('supervisor').value || 'Não informado';

        let userObj = {};
        try { userObj = JSON.parse(localStorage.getItem('patrimonial_user') || '{}'); } catch (e) { /* ignore */ }
        const supervisorId = userObj.id || 1;

        let enviados = 0;
        const naoMapeados = [];
        const erros = [];

        for (const condNome of Object.keys(porCondominio)) {
            const condId = mapaCondominios[normalizarNomeCondominio(condNome)];
            if (!condId) {
                naoMapeados.push(condNome);
                continue;
            }

            const regs = porCondominio[condNome].sort((a, b) => obterValorTempo(a.horario) - obterValorTempo(b.horario));
            const linhasLog = regs.map(r => `[${r.horario}] ${r.fase} - Agente: ${r.agente}`);
            const logBruto = `Supervisor: ${supervisor} | Turno: ${turno}\n` + linhasLog.join('\n');

            const payload = {
                condominio_id: condId,
                data_plantao_ronda: dataPlantao,
                escala_plantao: escalaPlantao,
                log_ronda_bruto: logBruto,
                supervisor_id: supervisorId,
                relatorio_processado: `Rondas registradas via App Rondas e Paradas (${regs.length} foto(s)).`
            };

            const postRes = await fetch(`${baseUrl}/api/rondas`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${token}`
                },
                body: JSON.stringify(payload)
            });

            if (postRes.ok) {
                enviados++;
            } else {
                const errData = await postRes.json().catch(() => ({}));
                erros.push(`${condNome}: ${errData.message || postRes.status}`);
            }
        }

        let resumo = `🔗 Patrimonial IA: ${enviados} condomínio(s) enviado(s)!`;
        if (naoMapeados.length > 0) {
            resumo += `\n\n⚠️ Não encontrados no Patrimonial IA:\n• ${naoMapeados.join('\n• ')}`;
        }
        if (erros.length > 0) {
            resumo += `\n\n❌ Erros:\n• ${erros.join('\n• ')}`;
        }
        if (!silencioso) alert(resumo);
        return resumo;
    } catch (err) {
        console.error('Erro ao enviar rondas para Patrimonial IA:', err);
        const msgErr = '❌ Patrimonial IA: erro ao comunicar com o servidor.';
        if (!silencioso) alert(msgErr);
        return msgErr;
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.innerHTML = '🔗 Enviar Rondas para Patrimonial IA';
        }
    }
}

async function enviarParadasPatrimonial(silencioso = false) {
    const registrosParada = registros.filter(r => r.modo === 'parada');
    if (registrosParada.length === 0) {
        if (!silencioso) alert('Não há registros de Paradas na fila atual para enviar.');
        return '';
    }

    const token = localStorage.getItem('patrimonial_token');
    if (!token) {
        if (!silencioso) {
            alert('Faça login no Patrimonial IA nas Configurações (⚙️) antes de enviar.');
            if (typeof abrirModalConfig === 'function') abrirModalConfig();
        }
        return '';
    }

    if (typeof obterExcelBase64 !== 'function') {
        return '❌ Patrimonial IA (Paradas): gerador de Excel não carregado.';
    }

    const excelBase64 = obterExcelBase64('parada');
    if (!excelBase64) {
        return '❌ Patrimonial IA (Paradas): não foi possível gerar a planilha.';
    }

    const baseUrl = obterPatrimonialUrl();
    const dataRelatorio = typeof obterDataRelatorio === 'function' ? obterDataRelatorio() : new Date();
    const dataHoje = dataRelatorio.toLocaleDateString('pt-BR').replace(/\//g, '-');
    const supervisor = (document.getElementById('supervisor').value || 'Supervisor').trim().replace(/\s+/g, '_');
    const nomeArquivo = `Relatorio_${supervisor}_parada_${dataHoje}.xlsx`;

    try {
        const byteChars = atob(excelBase64);
        const byteNumbers = new Array(byteChars.length);
        for (let i = 0; i < byteChars.length; i++) {
            byteNumbers[i] = byteChars.charCodeAt(i);
        }
        const blob = new Blob(
            [new Uint8Array(byteNumbers)],
            { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }
        );

        const formData = new FormData();
        formData.append('file', blob, nomeArquivo);

        const res = await fetch(`${baseUrl}/api/paradas/upload-process`, {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${token}`
            },
            body: formData
        });

        if (res.status === 401) {
            localStorage.removeItem('patrimonial_token');
            atualizarStatusPatrimonialUI();
            const msgExp = '⚠️ Patrimonial IA (Paradas): sessão expirada. Faça login novamente nas Configurações (⚙️).';
            if (!silencioso) alert(msgExp);
            return msgExp;
        }

        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
            console.error('Resposta 400/erro de /api/paradas/upload-process:', data);
            const msgErr = `❌ Patrimonial IA (Paradas): ${data.message || data.error || res.status}`;
            if (!silencioso) alert(msgErr);
            return msgErr;
        }

        const msgOk = `🛑 Patrimonial IA (Paradas): ${data.message || 'enviado com sucesso!'}`;
        if (!silencioso) alert(msgOk);
        return msgOk;
    } catch (err) {
        console.error('Erro ao enviar paradas para Patrimonial IA:', err);
        const msgErr = '❌ Patrimonial IA (Paradas): erro ao comunicar com o servidor.';
        if (!silencioso) alert(msgErr);
        return msgErr;
    }
}
