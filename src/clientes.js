const { createClient } = window.supabase

const supabaseUrl = 'https://tioqayfuqigkrakxlecx.supabase.co'
const supabaseKey = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InRpb3FheWZ1cWlna3Jha3hsZWN4Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODYxNTE5NDksImV4cCI6MjEwMTcyNzk0OX0.HD_36_xe7Ms7_K0hefJ_H3vKx1SPnmvMeML55kcINUI'
const supabase = createClient(supabaseUrl, supabaseKey)

// Estado Global
let todosLosClientes = []
let clienteSeleccionadoId = null
let pestanaActivaDetalle = 'fincas'

// 1. Guard de Autenticación
async function validarSesion() {
    const datos = await window.AuthGuard.requireSession(supabase)
    if (!datos) return

    const nombreUsuario = datos.nombre_completo || datos.email
    const userEmail = document.getElementById('user-email') || document.getElementById('usuario-info') || document.getElementById('admin-email') || document.getElementById('cajero-email')
    if (userEmail) {
        userEmail.textContent = nombreUsuario
    }

    cargarClientes()
}

// 2. Cargar Lista General de Clientes
async function cargarClientes() {
    const listaEl = document.getElementById('lista-clientes')
    const countEl = document.getElementById('clientes-count')
    const selectAbono = document.getElementById('abono-cliente-id')

    listaEl.innerHTML = '<div class="space-y-4 p-4">' + '<span class="skeleton w-3/4"></span><span class="skeleton w-1/2"></span>'.repeat(4) + '</div>'

    try {
        const { data: clientes, error } = await supabase
            .from('clientes')
            .select('*')
            .order('nombre', { ascending: true })

        if (error) throw error

        todosLosClientes = clientes || []
        if (countEl) countEl.textContent = todosLosClientes.length

        // Poblar Select Modal Abono
        if (selectAbono) {
            selectAbono.innerHTML = '<option value="">Selecciona un cliente...</option>'
            todosLosClientes.forEach(cli => {
                const opt = document.createElement('option')
                opt.value = cli.id
                opt.textContent = `${cli.nombre} (NIT: ${cli.nit || 'CF'}) - Saldo: Q${Number(cli.saldo_actual).toFixed(2)}`
                selectAbono.appendChild(opt)
            })
        }

        renderListaClientes(todosLosClientes)

    } catch (err) {
        console.error("Error al cargar clientes:", err)
        listaEl.innerHTML = UI.vacio('No se pudo cargar el directorio', UI.esc(err.message), 'alerta')
    }
}

// Renderizar la lista lateral de clientes
function renderListaClientes(list) {
    const listaEl = document.getElementById('lista-clientes')
    const query = document.getElementById('input-busqueda-cliente')?.value.toLowerCase().trim() || ''

    let filtrados = list
    if (query) {
        filtrados = list.filter(c => 
            c.nombre.toLowerCase().includes(query) || 
            (c.nit || '').toLowerCase().includes(query) || 
            (c.telefono || '').toLowerCase().includes(query)
        )
    }

    listaEl.innerHTML = ''
    if (filtrados.length === 0) {
        listaEl.innerHTML = query
            ? UI.vacio('Sin coincidencias', 'Prueba con otro nombre, NIT o teléfono.', 'buscar')
            : UI.vacio('Sin clientes registrados', 'Agrega el primero con Nuevo cliente.', 'clientes')
        return
    }

    let listaHtml = ''
    filtrados.forEach(cli => {
        const esSeleccionado = cli.id === clienteSeleccionadoId
        const saldo = Number(cli.saldo_actual) || 0

        listaHtml += `
            <button type="button" class="btn-seleccionar-cliente flex w-full items-start justify-between gap-3 px-4 py-2.5 text-left transition-colors hover:bg-raised aria-[current=true]:bg-brand-soft" data-id="${cli.id}" ${esSeleccionado ? 'aria-current="true"' : ''}>
                <span class="min-w-0">
                    <span class="block truncate font-medium">${UI.esc(cli.nombre)}</span>
                    <span class="block text-sm text-ink-3">NIT ${UI.esc(cli.nit || 'CF')}</span>
                </span>
                <span class="flex-none text-right">
                    <span class="block ${saldo > 0 ? 'font-semibold' : 'text-ink-3'}">${UI.dinero(saldo)}</span>
                    <span class="block text-sm text-ink-3">${saldo > 0 ? 'debe' : 'al día'}</span>
                </span>
            </button>
        `
    })

    listaEl.innerHTML = listaHtml

    listaEl.querySelectorAll('.btn-seleccionar-cliente').forEach(el => {
        el.addEventListener('click', () => {
            const cliId = el.getAttribute('data-id')
            seleccionarCliente(cliId)
            // En pantalla angosta el detalle queda debajo de la lista.
            if (window.matchMedia('(max-width: 1023px)').matches) {
                document.getElementById('vista-detalle-cliente').scrollIntoView({ block: 'start' })
            }
        })
    })
}

// Búsqueda en vivo
document.getElementById('input-busqueda-cliente')?.addEventListener('input', () => {
    renderListaClientes(todosLosClientes)
})

// 3. Seleccionar Cliente y Cargar Vista Detallada
async function seleccionarCliente(clienteId) {
    clienteSeleccionadoId = clienteId
    document.querySelectorAll('.btn-seleccionar-cliente').forEach(el => {
        if (el.getAttribute('data-id') === clienteId) el.setAttribute('aria-current', 'true')
        else el.removeAttribute('aria-current')
    })

    const cliente = todosLosClientes.find(c => c.id === clienteId)
    if (!cliente) return

    const vistaDetalle = document.getElementById('vista-detalle-cliente')

    const saldo = Number(cliente.saldo_actual) || 0
    const limite = Number(cliente.limite_credito) || 0

    const pctUsado = limite > 0 ? Math.min(100, Math.round((saldo / limite) * 100)) : 0
    const excedido = saldo > limite
    const estado = saldo <= 0 ? ['ok', 'Al día']
        : excedido ? ['danger', 'Sobre el límite']
        : pctUsado > 85 ? ['warn', 'Cerca del límite']
        : ['neutral', 'Con saldo']
    const colorBarra = excedido ? 'bg-danger' : pctUsado > 85 ? 'bg-warn' : 'bg-brand'
    const pestana = (id, texto) => `<button type="button" id="tab-btn-${id}" class="tab ${pestanaActivaDetalle === id ? 'is-active' : ''}" role="tab" aria-selected="${pestanaActivaDetalle === id}" aria-controls="contenido-pestana-detalle">${texto}</button>`

    vistaDetalle.innerHTML = `
        <div class="flex flex-wrap items-start justify-between gap-3 px-4 pt-4">
            <div class="min-w-0">
                <h2 class="text-xl">${UI.esc(cliente.nombre)}</h2>
                <p class="mt-1 flex flex-wrap gap-x-5 gap-y-1 text-ink-2">
                    <span>NIT ${UI.esc(cliente.nit || 'CF')}</span>
                    <span>${UI.esc(cliente.telefono || 'Sin teléfono')}</span>
                    <span>${UI.esc(cliente.direccion || 'Sin dirección')}</span>
                </p>
            </div>
            <span class="badge badge-${estado[0]}">${estado[1]}</span>
        </div>

        <div class="px-4 py-4">
            <dl class="grid grid-cols-3 gap-4">
                <div><dt class="figure-label">Debe</dt><dd class="figure-value">${UI.dinero(saldo)}</dd></div>
                <div><dt class="figure-label">Disponible</dt><dd class="figure-value">${UI.dinero(Math.max(0, limite - saldo))}</dd></div>
                <div><dt class="figure-label">Límite de crédito</dt><dd class="figure-value">${UI.dinero(limite)}</dd></div>
            </dl>
            ${limite > 0 ? `
            <div class="mt-3 h-1.5 overflow-hidden rounded-full bg-sunken" role="meter" aria-label="Crédito utilizado" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pctUsado}"><div class="h-full ${colorBarra}" style="width: ${pctUsado}%"></div></div>
            <p class="figure-note">${pctUsado}% del crédito utilizado</p>` : '<p class="figure-note mt-2">Sin crédito autorizado.</p>'}
        </div>

        <div class="tabs" role="tablist" aria-label="Información del cliente">
            ${pestana('fincas', 'Fincas')}${pestana('compras', 'Historial de ventas')}${pestana('abonos', 'Abonos')}
        </div>
        <div id="contenido-pestana-detalle" role="tabpanel"></div>
    `

    // Asignar Eventos a las Pestañas
    for (const id of ['fincas', 'compras', 'abonos']) {
        document.getElementById(`tab-btn-${id}`).addEventListener('click', () => {
            pestanaActivaDetalle = id
            seleccionarCliente(clienteId)
            document.getElementById(`tab-btn-${id}`).focus()
        })
    }

    // Cargar Contenido según Pestaña
    if (pestanaActivaDetalle === 'fincas') {
        await cargarFincasCliente(clienteId)
    } else if (pestanaActivaDetalle === 'compras') {
        await cargarComprasCliente(clienteId)
    } else if (pestanaActivaDetalle === 'abonos') {
        await cargarAbonosCliente(clienteId)
    }
}

// 4. Tab 1: Cargar Fincas del Cliente
async function cargarFincasCliente(clienteId) {
    const contenedor = document.getElementById('contenido-pestana-detalle')
    contenedor.innerHTML = `
        <div class="flex justify-end border-b border-line px-4 py-2"><button type="button" id="btn-nueva-finca" class="btn btn-secondary btn-sm">${UI.icono('mas')}Agregar finca</button></div>
        <div class="tbl-wrap">
            <table class="tbl">
                <thead><tr><th>Finca</th><th>Ubicación</th><th>Explotación</th><th class="num">Tamaño</th></tr></thead>
                <tbody id="tabla-fincas-body">${UI.filasCarga(4, 3)}</tbody>
            </table>
        </div>
    `
    // Se toma ahora: si se cambia de cliente mientras carga, la respuesta
    // tardía escribe en la tabla ya retirada y no en la del otro cliente.
    const tbody = document.getElementById('tabla-fincas-body')

    document.getElementById('btn-nueva-finca')?.addEventListener('click', () => {
        abrirModalFinca(clienteId)
    })

    try {
        const { data: fincas, error } = await supabase
            .from('fincas')
            .select('*')
            .eq('cliente_id', clienteId)
            .order('created_at', { ascending: false })

        if (error) throw error


        if (!fincas || fincas.length === 0) {
            tbody.innerHTML = UI.filaVacia(4, 'Sin fincas registradas', '', 'finca')
            return
        }

        let fincasHtml = ''
        fincas.forEach(f => {
            fincasHtml += `
                <tr>
                    <td class="main">${UI.esc(f.nombre_finca)}</td>
                    <td>${UI.esc(f.ubicacion || 'Sin ubicación')}</td>
                    <td>${UI.esc(f.tipo_explotacion || 'General')}</td>
                    <td class="num">${UI.esc(f.tamano_hectareas || 0)} Mz/Ha</td>
                </tr>
            `
        })
        tbody.innerHTML = fincasHtml
    } catch (err) {
        console.error("Error al cargar fincas:", err)
        tbody.innerHTML = UI.filaError(4, UI.esc(err.message))
    }
}

// 5. Tab 2: Cargar Compras del Cliente
async function cargarComprasCliente(clienteId) {
    const contenedor = document.getElementById('contenido-pestana-detalle')
    contenedor.innerHTML = `
        <div class="tbl-wrap">
            <table class="tbl">
                <thead><tr><th>Venta</th><th>Fecha</th><th>Estado</th><th class="num">Total</th></tr></thead>
                <tbody id="tabla-compras-body">${UI.filasCarga(4, 3)}</tbody>
            </table>
        </div>
    `
    // Se toma ahora: si se cambia de cliente mientras carga, la respuesta
    // tardía escribe en la tabla ya retirada y no en la del otro cliente.
    const tbody = document.getElementById('tabla-compras-body')

    try {
        const { data: ventas, error } = await supabase
            .from('ventas')
            .select('*')
            .eq('cliente_id', clienteId)
            .order('fecha_venta', { ascending: false })
            .limit(20)

        if (error) throw error


        if (!ventas || ventas.length === 0) {
            tbody.innerHTML = UI.filaVacia(4, 'Sin ventas registradas', '', 'factura')
            return
        }

        let ventasHtml = ''
        ventas.forEach(v => {
            const fechaStr = new Date(v.fecha_venta).toLocaleString('es-GT', { dateStyle: 'short', timeStyle: 'short' })

            ventasHtml += `
                <tr class="${v.anulada_en ? 'is-void' : ''}">
                    <td class="main">#${v.id.substring(0, 8)}</td>
                    <td class="whitespace-nowrap">${fechaStr}</td>
                    <td>${v.anulada_en ? '<span class="badge badge-danger">Anulada</span>'
                        : v.estado_factura === 'pendiente' ? '<span class="badge badge-warn">Pendiente</span>'
                        : '<span class="badge badge-ok">Facturada</span>'}</td>
                    <td class="num main">${UI.dinero(v.total)}</td>
                </tr>
            `
        })
        tbody.innerHTML = ventasHtml
    } catch (err) {
        console.error("Error cargando ventas:", err)
        tbody.innerHTML = UI.filaError(4, UI.esc(err.message))
    }
}

// 6. Tab 3: Cargar Abonos del Cliente
async function cargarAbonosCliente(clienteId) {
    const contenedor = document.getElementById('contenido-pestana-detalle')
    contenedor.innerHTML = `
        <div class="tbl-wrap">
            <table class="tbl">
                <thead><tr><th>Fecha</th><th>Forma de pago</th><th>Referencia</th><th class="num">Monto</th></tr></thead>
                <tbody id="tabla-abonos-body">${UI.filasCarga(4, 3)}</tbody>
            </table>
        </div>
    `
    // Se toma ahora: si se cambia de cliente mientras carga, la respuesta
    // tardía escribe en la tabla ya retirada y no en la del otro cliente.
    const tbody = document.getElementById('tabla-abonos-body')

    try {
        const { data: abonos, error } = await supabase
            .from('pagos_credito')
            .select('*')
            .eq('cliente_id', clienteId)
            .order('created_at', { ascending: false })

        if (error) throw error


        if (!abonos || abonos.length === 0) {
            tbody.innerHTML = UI.filaVacia(4, 'Sin abonos registrados', '', 'efectivo')
            return
        }

        let abonosHtml = ''
        abonos.forEach(a => {
            const fechaStr = new Date(a.created_at).toLocaleString('es-GT', { dateStyle: 'short', timeStyle: 'short' })

            abonosHtml += `
                <tr>
                    <td class="whitespace-nowrap">${fechaStr}</td>
                    <td>${UI.esc((a.metodo_pago || '').charAt(0) + (a.metodo_pago || '').slice(1).toLowerCase())}</td>
                    <td>${a.numero_referencia ? UI.esc(a.numero_referencia) : '<span class="text-ink-3">Sin referencia</span>'}</td>
                    <td class="num main">${UI.dinero(a.monto)}</td>
                </tr>
            `
        })
        tbody.innerHTML = abonosHtml
    } catch (err) {
        console.error("Error al cargar abonos:", err)
        tbody.innerHTML = UI.filaError(4, UI.esc(err.message))
    }
}

// 7. Modales (Cliente, Finca, Abono)
const modalCliente = document.getElementById('modal-cliente')
const modalFinca = document.getElementById('modal-finca')
const modalAbono = document.getElementById('modal-abono')

document.getElementById('btn-nuevo-cliente')?.addEventListener('click', () => modalCliente.classList.remove('hidden'))
document.getElementById('btn-cerrar-modal-cliente')?.addEventListener('click', () => modalCliente.classList.add('hidden'))
document.getElementById('btn-cerrar-modal-cliente-x')?.addEventListener('click', () => modalCliente.classList.add('hidden'))

function abrirModalFinca(clienteId) {
    document.getElementById('finca-cliente-id').value = clienteId
    modalFinca.classList.remove('hidden')
}
document.getElementById('btn-cerrar-modal-finca')?.addEventListener('click', () => modalFinca.classList.add('hidden'))
document.getElementById('btn-cerrar-modal-finca-x')?.addEventListener('click', () => modalFinca.classList.add('hidden'))

document.getElementById('btn-nuevo-abono')?.addEventListener('click', () => {
    if (clienteSeleccionadoId) {
        document.getElementById('abono-cliente-id').value = clienteSeleccionadoId
    }
    modalAbono.classList.remove('hidden')
})
document.getElementById('btn-cerrar-modal-abono')?.addEventListener('click', () => modalAbono.classList.add('hidden'))
document.getElementById('btn-cerrar-modal-abono-x')?.addEventListener('click', () => modalAbono.classList.add('hidden'))

// Submit Form Cliente
document.getElementById('form-cliente')?.addEventListener('submit', async (e) => {
    e.preventDefault()

    const btnGuardar = document.getElementById('btn-guardar-cliente')
    const textoOrig = btnGuardar.textContent
    btnGuardar.textContent = 'Guardando…'
    btnGuardar.disabled = true

    const nombre = document.getElementById('cli-nombre').value.trim()
    const nit = document.getElementById('cli-nit').value.trim() || 'CF'
    const telefono = document.getElementById('cli-telefono').value.trim()
    const direccion = document.getElementById('cli-direccion').value.trim()
    const limite = parseFloat(document.getElementById('cli-limite').value) || 0

    try {
        const { error } = await supabase
            .from('clientes')
            .insert([{
                nombre,
                nit,
                telefono,
                direccion,
                limite_credito: limite,
                saldo_actual: 0
            }])

        if (error) throw error

        UI.aviso('Cliente creado.')
        document.getElementById('form-cliente').reset()
        modalCliente.classList.add('hidden')
        await cargarClientes()
    } catch (err) {
        console.error("Error al crear cliente:", err)
        alert("Error al guardar cliente: " + (err.message || err))
    } finally {
        btnGuardar.textContent = textoOrig
        btnGuardar.disabled = false
    }
})

// Submit Form Finca
document.getElementById('form-finca')?.addEventListener('submit', async (e) => {
    e.preventDefault()

    const btnGuardar = document.getElementById('btn-guardar-finca')
    const textoOrig = btnGuardar.textContent
    btnGuardar.textContent = 'Guardando…'
    btnGuardar.disabled = true

    const clienteId = document.getElementById('finca-cliente-id').value
    const nombreFinca = document.getElementById('finc-nombre').value.trim()
    const ubicacion = document.getElementById('finc-ubicacion').value.trim()
    const tipo = document.getElementById('finc-tipo').value
    const tamano = parseFloat(document.getElementById('finc-tamano').value) || 0

    try {
        const { error } = await supabase
            .from('fincas')
            .insert([{
                cliente_id: clienteId,
                nombre_finca: nombreFinca,
                ubicacion: ubicacion,
                tipo_explotacion: tipo,
                tamano_hectareas: tamano
            }])

        if (error) throw error

        document.getElementById('form-finca').reset()
        modalFinca.classList.add('hidden')
        await cargarFincasCliente(clienteId)
    } catch (err) {
        console.error("Error al crear finca:", err)
        alert("Error al guardar finca: " + (err.message || err))
    } finally {
        btnGuardar.textContent = textoOrig
        btnGuardar.disabled = false
    }
})

// Submit Form Abono (RPC registrar_abono_credito)
document.getElementById('form-abono')?.addEventListener('submit', async (e) => {
    e.preventDefault()

    const btnGuardar = document.getElementById('btn-guardar-abono')
    const textoOrig = btnGuardar.textContent
    btnGuardar.textContent = 'Guardando…'
    btnGuardar.disabled = true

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
        document.getElementById('form-abono').reset()
        modalAbono.classList.add('hidden')
        await cargarClientes()
        if (clienteSeleccionadoId) {
            seleccionarCliente(clienteSeleccionadoId)
        }
    } catch (err) {
        console.error("Error al registrar abono:", err)
        alert("Error al procesar el abono: " + (err.message || err))
    } finally {
        btnGuardar.textContent = textoOrig
        btnGuardar.disabled = false
    }
})

// Tecla Escape para modales
document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
        modalCliente.classList.add('hidden')
        modalFinca.classList.add('hidden')
        modalAbono.classList.add('hidden')
    }
})

// Logout
document.getElementById('btn-logout')?.addEventListener('click', async () => {
    await window.AuthGuard.cerrarSesion(supabase)
    window.location.href = 'index.html'
})

// Inicializar
validarSesion()
