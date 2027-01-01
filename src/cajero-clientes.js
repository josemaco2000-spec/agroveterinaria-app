const { createClient } = window.supabase

const supabaseUrl = 'https://tioqayfuqigkrakxlecx.supabase.co'
const supabaseKey = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InRpb3FheWZ1cWlna3Jha3hsZWN4Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODYxNTE5NDksImV4cCI6MjEwMTcyNzk0OX0.HD_36_xe7Ms7_K0hefJ_H3vKx1SPnmvMeML55kcINUI'
const supabase = createClient(supabaseUrl, supabaseKey)

let todosLosClientes = []

// 1. Guard de Autenticación y Rol
async function validarSesion() {
    const datos = await window.AuthGuard.requireSession(supabase, {
        rolExcluido: 'admin',
        redirectRolInvalido: 'admin.html',
    })
    if (!datos) return

    const cajeroEmailEl = document.getElementById('cajero-email') || document.getElementById('user-email') || document.getElementById('admin-email') || document.getElementById('usuario-info')
    if (cajeroEmailEl) {
        cajeroEmailEl.textContent = datos.nombre_completo || datos.email || 'Usuario'
    }

    await cargarClientes()
}

// 2. Cargar Lista de Clientes
async function cargarClientes() {
    const grid = document.getElementById('grid-clientes')
    if (!grid) return

    grid.innerHTML = UI.filasCarga(6)

    try {
        const { data: clientes, error } = await supabase
            .from('clientes')
            .select('*')
            .order('nombre', { ascending: true })

        if (error) throw error

        todosLosClientes = clientes || []
        renderizarClientes(todosLosClientes)
    } catch (err) {
        console.error("Error al cargar clientes:", err)
        grid.innerHTML = UI.filaError(6, 'Revisa la conexión y recarga la página.')
    }
}

// 3. Renderizar Clientes en Grid Gran Formato
function renderizarClientes(lista) {
    const grid = document.getElementById('grid-clientes')
    if (!grid) return

    grid.innerHTML = ''

    if (lista.length === 0) {
        grid.innerHTML = UI.filaVacia(6, 'Ningún cliente coincide', 'Prueba con otra parte del nombre o del NIT.', 'clientes')
        return
    }

    let gridHtml = ''
    lista.forEach(cli => {
        const saldo = Number(cli.saldo_actual || 0)
        const limite = Number(cli.limite_credito || 0)

        gridHtml += `
            <tr>
                <td><div class="main">${UI.esc(cli.nombre)}</div><div class="sub">${cli.nit ? `NIT ${UI.esc(cli.nit)}` : 'Consumidor final'}</div></td>
                <td class="whitespace-nowrap">${cli.telefono ? UI.esc(cli.telefono) : '<span class="text-ink-3">Sin teléfono</span>'}</td>
                <td class="num ${saldo > 0 ? 'main' : 'text-ink-3'}">${UI.dinero(saldo)}</td>
                <td class="num">${UI.dinero(limite)}</td>
                <td class="num">${UI.dinero(Math.max(0, limite - saldo))}</td>
                <td class="acts">
                    <button type="button" class="btn-ver-fincas btn btn-ghost btn-sm" data-id="${cli.id}" data-nombre="${UI.esc(cli.nombre)}">Ver fincas</button>
                    <button type="button" class="btn-abono-cliente btn btn-secondary btn-sm" data-id="${cli.id}" data-nombre="${UI.esc(cli.nombre)}">Registrar abono</button>
                </td>
            </tr>
        `
    })

    grid.innerHTML = gridHtml

    // Listeners
    grid.querySelectorAll('.btn-abono-cliente').forEach(btn => {
        btn.addEventListener('click', () => {
            const id = btn.getAttribute('data-id')
            const nombre = btn.getAttribute('data-nombre')
            abrirModalAbono(id, nombre)
        })
    })

    grid.querySelectorAll('.btn-ver-fincas').forEach(btn => {
        btn.addEventListener('click', () => {
            const id = btn.getAttribute('data-id')
            const nombre = btn.getAttribute('data-nombre')
            abrirModalFincas(id, nombre)
        })
    })
}

// 4. Lógica Modal Abono
const modalAbono = document.getElementById('modal-abono')
const formAbono = document.getElementById('form-abono')

function abrirModalAbono(clienteId, clienteNombre) {
    if (!modalAbono) return

    document.getElementById('abono-cliente-id').value = clienteId
    document.getElementById('abono-cliente-nombre').textContent = clienteNombre
    document.getElementById('abono-monto').value = ''
    document.getElementById('abono-referencia').value = ''
    document.getElementById('abono-observaciones').value = ''

    modalAbono.classList.remove('hidden')
    setTimeout(() => document.getElementById('abono-monto')?.focus(), 150)
}

function cerrarModalAbono() {
    modalAbono?.classList.add('hidden')
}

document.getElementById('btn-cerrar-modal-abono')?.addEventListener('click', cerrarModalAbono)
document.getElementById('btn-cancelar-abono')?.addEventListener('click', cerrarModalAbono)

if (formAbono) {
    formAbono.addEventListener('submit', async (e) => {
        e.preventDefault()

        const btnGuardar = document.getElementById('btn-guardar-abono')
        const textoOrig = btnGuardar ? btnGuardar.textContent : 'Guardar Abono'
        if (btnGuardar) {
            btnGuardar.textContent = 'Guardando…'
            btnGuardar.disabled = true
        }

        const clienteId = document.getElementById('abono-cliente-id').value
        const monto = parseFloat(document.getElementById('abono-monto').value) || 0
        const metodo = document.getElementById('abono-metodo').value
        const referencia = document.getElementById('abono-referencia').value.trim()
        const observaciones = document.getElementById('abono-observaciones').value.trim()

        try {
            const { data: { session } } = await supabase.auth.getSession()

            const { error } = await supabase.rpc('registrar_abono_credito', {
                p_cliente_id: clienteId,
                p_monto: monto,
                p_metodo_pago: metodo,
                p_numero_referencia: referencia || null,
                p_observaciones: observaciones || null,
                p_usuario_id: session?.user?.id || null
            })

            if (error) throw error

            UI.aviso(`Abono de ${UI.dinero(monto)} registrado.`)
            cerrarModalAbono()
            await cargarClientes()

        } catch (err) {
            console.error("Error al registrar abono:", err)
            alert("Error al procesar el abono: " + (err.message || err))
        } finally {
            if (btnGuardar) {
                btnGuardar.textContent = textoOrig
                btnGuardar.disabled = false
            }
        }
    })
}

// 5. Lógica Modal Ver Fincas (Read-Only)
const modalFincas = document.getElementById('modal-fincas')
const listaFincasModal = document.getElementById('lista-fincas-modal')

async function abrirModalFincas(clienteId, clienteNombre) {
    if (!modalFincas || !listaFincasModal) return

    document.getElementById('fincas-cliente-nombre').textContent = clienteNombre
    listaFincasModal.innerHTML = '<div class="space-y-2 py-3"><span class="skeleton w-1/2"></span><span class="skeleton w-1/3"></span></div>'
    modalFincas.classList.remove('hidden')

    try {
        const { data: fincas, error } = await supabase
            .from('fincas')
            .select('*')
            .eq('cliente_id', clienteId)
            .order('nombre_finca', { ascending: true })

        if (error) throw error

        if (!fincas || fincas.length === 0) {
            listaFincasModal.innerHTML = UI.vacio('Sin fincas registradas', '', 'finca')
            return
        }

        listaFincasModal.innerHTML = fincas.map(f => `
            <div class="py-2.5">
                <h3>${UI.esc(f.nombre_finca)}</h3>
                <p class="text-ink-2">${UI.esc(f.ubicacion || 'Sin ubicación')}${f.superficie_manzanas ? `, ${UI.esc(f.superficie_manzanas)} manzanas` : ''}</p>
            </div>
        `).join('')

    } catch (err) {
        console.error("Error al cargar fincas:", err)
        listaFincasModal.innerHTML = UI.vacio('No se pudieron cargar las fincas', 'Revisa la conexión e intenta de nuevo.', 'alerta')
    }
}

function cerrarModalFincas() {
    modalFincas?.classList.add('hidden')
}

document.getElementById('btn-cerrar-modal-fincas')?.addEventListener('click', cerrarModalFincas)
document.getElementById('btn-cerrar-fincas-footer')?.addEventListener('click', cerrarModalFincas)

// Buscador en tiempo real
document.getElementById('input-busqueda-cliente')?.addEventListener('input', (e) => {
    const query = e.target.value.toLowerCase().trim()
    const filtrados = todosLosClientes.filter(c => {
        const nombre = (c.nombre || '').toLowerCase()
        const nit = (c.nit || '').toLowerCase()
        return nombre.includes(query) || nit.includes(query)
    })
    renderizarClientes(filtrados)
})

// Inicialización
document.addEventListener('DOMContentLoaded', () => {
    validarSesion()
})
