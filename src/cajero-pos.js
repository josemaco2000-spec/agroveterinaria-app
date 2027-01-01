const { createClient } = window.supabase

const supabaseUrl = 'https://tioqayfuqigkrakxlecx.supabase.co'
const supabaseKey = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InRpb3FheWZ1cWlna3Jha3hsZWN4Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODYxNTE5NDksImV4cCI6MjEwMTcyNzk0OX0.HD_36_xe7Ms7_K0hefJ_H3vKx1SPnmvMeML55kcINUI'
const supabase = createClient(supabaseUrl, supabaseKey)

// Estado Global de POS
let catalogo = []
let carrito = []
let listaClientesPOS = []
let clienteSeleccionadoId = ''
let fincaSeleccionadaId = ''
let tipoPagoSeleccionado = 'EFECTIVO'
let cajeroNombreCompleto = 'Usuario'

// 0. Estado de Conexión
function actualizarStatusConexionUI() {
    const badge = document.getElementById('status-conexion')
    if (badge) {
        window.UI.pintarConexion(badge)
        if (navigator.onLine && !window.Conexion.servidorResponde) {
            badge.className = 'badge badge-warn'
            badge.textContent = 'Sin internet'
        }
    }

    actualizarBadgeVentasPendientes()
}

// Indicador visible de ventas offline aún sin sincronizar (no queda solo
// en un console.error invisible: el cajero ve cuántas ventas están
// pendientes en la cola de ESTE dispositivo -- ver sync-queue.js).
async function actualizarBadgeVentasPendientes() {
    const badge = document.getElementById('badge-ventas-pendientes')
    const texto = document.getElementById('badge-ventas-pendientes-texto')
    if (!badge || !texto) return

    const pendientes = await window.SyncQueue.contarPendientes()
    if (pendientes > 0) {
        texto.textContent = `${pendientes} operación(es) pendiente(s)`
        badge.classList.remove('hidden')
    } else {
        badge.classList.add('hidden')
    }
}

// sync-queue.js sincroniza solo (se carga en todas las páginas y se
// dispara al reconectar); acá solo reaccionamos para refrescar esta UI.
window.addEventListener('sync-queue:completado', async ({ detail }) => {
    if (detail.procesadas > 0) {
        mostrarToast(`Sincronización: ${detail.procesadas} venta(s)/ajuste(s) offline guardado(s) en la nube.`, 'success')
    }
    if (detail.fallidasDefinitivas > 0) {
        mostrarToast(`${detail.fallidasDefinitivas} operación(es) offline NO se pudieron sincronizar (requieren revisión del administrador).`, 'error')
    }
    actualizarBadgeVentasPendientes()
    await Promise.all([cargarCatalogo(), cargarClientesPOS()])
})

window.addEventListener('online', actualizarStatusConexionUI)
window.addEventListener('offline', actualizarStatusConexionUI)

// Refrescar catálogo/stock al volver a esta pestaña (p.ej. después de que
// un admin realice un traslado de inventario en otra pestaña/dispositivo),
// para que el POS refleje el stock actualizado sin requerir recarga manual.
document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && navigator.onLine) {
        cargarCatalogo()
    }
})

// La sincronización de ventas/ajustes pendientes ahora vive en
// sync-queue.js (Fase 4) -- se dispara sola al reconectar en cualquier
// página, no solo en el POS. El listener de 'sync-queue:completado' más
// arriba se encarga de refrescar esta UI cuando termina.

// 1. Guard de Autenticación y Rol Vendedor
async function validarSesion() {
    try {
        const datos = await window.AuthGuard.requireSession(supabase, {
            rolExcluido: 'admin',
            redirectRolInvalido: 'admin.html',
        })
        if (!datos) return

        cajeroNombreCompleto = datos.nombre_completo || datos.email || 'Usuario'

        const cajeroEmailEl = document.getElementById('cajero-email') || document.getElementById('user-email') || document.getElementById('admin-email') || document.getElementById('usuario-info')
        if (cajeroEmailEl) {
            cajeroEmailEl.textContent = cajeroNombreCompleto
        }

        actualizarStatusConexionUI()

        // Cargar datos del POS
        await Promise.all([
            cargarCatalogo(),
            cargarClientesPOS()
        ])

    } catch (err) {
        console.error("Error en validación de sesión POS:", err)
        window.location.href = 'index.html'
    }
}

// Sincroniza presentaciones+stock+clientes contra Supabase (Fase 3, ver
// sync-catalogo.js) una sola vez aunque cargarCatalogo() y
// cargarClientesPOS() se disparen juntos (Promise.all).
let sincronizacionEnCurso = null
function garantizarCatalogoSincronizado() {
    if (!navigator.onLine) return Promise.resolve()
    if (!sincronizacionEnCurso) {
        sincronizacionEnCurso = window.SyncCatalogo.sincronizarCatalogo(supabase).finally(() => {
            sincronizacionEnCurso = null
        })
    }
    return sincronizacionEnCurso
}

// 2. Cargar Catálogo de Productos y Presentaciones
async function cargarCatalogo() {
    const grid = document.getElementById('grid-productos')
    if (!grid) return

    if (catalogo.length === 0) grid.innerHTML = PosVista.CATALOGO_CARGANDO

    // Primero lo guardado en este equipo, para vender sin esperar a la red.
    if (catalogo.length === 0) {
        catalogo = await window.SyncCatalogo.obtenerCatalogoLocal()
        if (catalogo.length > 0) mostrarCatalogo()
    }

    await garantizarCatalogoSincronizado()
    catalogo = await window.SyncCatalogo.obtenerCatalogoLocal()
    mostrarCatalogo()
    actualizarStatusConexionUI()
}

// La venta ya quedó registrada: refrescar la existencia no debe retener al
// cajero ni mostrarse como un error de la venta.
function refrescarTrasVenta() {
    cargarCatalogo().catch((err) => console.error('No se pudo refrescar el catálogo:', err))
}

// Redibuja respetando lo que se esté buscando.
function mostrarCatalogo() {
    const busqueda = document.getElementById('input-busqueda')
    if (busqueda?.value.trim()) busqueda.dispatchEvent(new Event('input'))
    else renderCatalogo(catalogo)
}

// 3. Renderizar Catálogo de Tarjetas Gran Formato
// ─────────────────────────────────────────────────────────────────────────────
// renderCatalogo ─ agrupa presentaciones por producto_id
// 1 tarjeta por producto. Si tiene >1 presentación abre modal rápido.
// ─────────────────────────────────────────────────────────────────────────────
function renderCatalogo(items) {
    const grid = document.getElementById('grid-productos')
    if (!grid) return
    grid.innerHTML = ''

    if (!items || items.length === 0) {
        grid.innerHTML = PosVista.mensajeCatalogo('Ningún producto con existencia', 'Prueba con otro nombre o código, o pide que trasladen existencia al Área de Venta.')
        return
    }

    // 1. Agrupar presentaciones por producto_id
    const grupos = new Map()
    items.forEach(pres => {
        const prod = pres.productos
        if (!grupos.has(prod.id)) grupos.set(prod.id, { prod, presentaciones: [] })
        grupos.get(prod.id).presentaciones.push(pres)
    })

    // 2. Renderizar una tarjeta por producto
    grid.innerHTML = [...grupos.values()].map(PosVista.ficha).join('')

    // 3. Eventos
    grid.querySelectorAll('.btn-agregar-carrito').forEach(btn => {
        btn.addEventListener('click', () => {
            const prodId = btn.getAttribute('data-producto-id')
            const grupo  = grupos.get(prodId)
            if (!grupo) return

            if (grupo.presentaciones.length === 1) {
                agregarAlCarrito(grupo.presentaciones[0])   // directo
            } else {
                abrirModalPresentacionesPOS(grupo.prod, grupo.presentaciones)
            }
        })
    })
}

function abrirModalPresentacionesPOS(prod, presentaciones) {
    PosVista.elegirPresentacion(prod, presentaciones, agregarAlCarrito)
}

// Buscador en Tiempo Real (agrupa por producto — filtra en nivel de presentación)
const inputBusqueda = document.getElementById('input-busqueda')
// Espera una pausa al escribir antes de redibujar: recrear todas las
// tarjetas en cada tecla bloqueaba la página con catálogos grandes.
const ESPERA_BUSQUEDA_MS = 150
let temporizadorBusqueda = null

if (inputBusqueda) {
    const filtrarCatalogo = () => {
        const query = inputBusqueda.value.toLowerCase().trim()
        const filtrados = catalogo.filter(p => {
            const nombreProd = (p.productos?.nombre || '').toLowerCase()
            const nombrePres = (p.nombre_presentacion || '').toLowerCase()
            const codigo     = (p.productos?.codigo_barras || '').toLowerCase()
            return nombreProd.includes(query) || nombrePres.includes(query) || codigo.includes(query)
        })
        renderCatalogo(filtrados)
    }

    PosVista.alPresionarEnter(inputBusqueda, filtrarCatalogo)
    inputBusqueda.addEventListener('input', () => {
        clearTimeout(temporizadorBusqueda)
        temporizadorBusqueda = setTimeout(filtrarCatalogo, ESPERA_BUSQUEDA_MS)
    })
}

// 4. Lógica de Carrito de Compras
function agregarAlCarrito(presItem) {
    const prod = presItem.productos
    const stockBaseTotal = Number(prod.stock_base) || 0
    const factor = Number(presItem.factor_conversion || 1)

    const stockBaseUsado = carrito
        .filter(item => item.productoId === prod.id)
        .reduce((sum, item) => sum + (Number(item.cantidad) * Number(item.factorConversion)), 0)

    if ((stockBaseUsado + factor) > stockBaseTotal) {
        alert(`Stock insuficiente. El stock base disponible de "${prod.nombre}" es de ${stockBaseTotal.toFixed(3)} ${prod.unidad_base}.`)
        return
    }

    const itemEnCarrito = carrito.find(item => item.presentacionId === presItem.id)

    if (itemEnCarrito) {
        itemEnCarrito.cantidad += 1
    } else {
        carrito.push({
            presentacionId: presItem.id,
            productoId: prod.id,
            nombreProducto: prod.nombre,
            nombrePresentacion: presItem.nombre_presentacion,
            precioVenta: Number(presItem.precio_venta) || 0,
            factorConversion: factor,
            unidadBase: prod.unidad_base,
            stockBase: stockBaseTotal,
            cantidad: 1,
            descuentoPorcentaje: 0
        })
    }

    renderCarrito()
}

function cambiarCantidadDirecta(index, nuevaCantidad) {
    const item = carrito[index]
    if (!item) return

    const cantNum = parseFloat(nuevaCantidad)
    if (isNaN(cantNum) || cantNum <= 0) {
        item.cantidad = 0
    } else {
        item.cantidad = Math.round(cantNum * 1000) / 1000
    }

    renderCarrito()
}

function cambiarPresentacionItem(index, nuevaPresId) {
    const item = carrito[index]
    if (!item) return

    const presItem = catalogo.find(p => p.id === nuevaPresId)
    if (presItem) {
        item.presentacionId = presItem.id
        item.nombrePresentacion = presItem.nombre_presentacion
        item.factorConversion = Number(presItem.factor_conversion) || 1
        item.precioVenta = Number(presItem.precio_venta) || 0
        // El precio rebajado se autorizó para la presentación anterior.
        if (item.descuentoPorcentaje > 0) {
            item.descuentoPorcentaje = 0
            mostrarToast('Se quitó el descuento: cambió la presentación')
        }
    }

    renderCarrito()
}

function venderTodoElDisponible(index) {
    const item = carrito[index]
    if (!item) return

    const stockBaseTotal = Number(item.stockBase) || 0
    const stockUsadoOtros = carrito
        .filter((i, idx) => i.productoId === item.productoId && idx !== index)
        .reduce((sum, i) => sum + (Number(i.cantidad) * Number(i.factorConversion)), 0)

    const stockDisponibleRestante = Math.max(0, stockBaseTotal - stockUsadoOtros)
    const factor = Number(item.factorConversion) || 1

    if (factor > 0) {
        const cantMax = stockDisponibleRestante / factor
        item.cantidad = Math.max(0, Math.floor(cantMax * 1000) / 1000)
    }

    renderCarrito()
}

function vaciarCarrito() {
    carrito = []
    renderCarrito()
}

document.getElementById('btn-vaciar-carrito')?.addEventListener('click', () => {
    if (carrito.length > 0 && confirm("¿Deseas vaciar el carrito de compras?")) {
        vaciarCarrito()
    }
})

// Renderizar Carrito
function renderCarrito() {
    const lista = document.getElementById('lista-carrito')
    const totalEl = document.getElementById('total-carrito')

    if (!lista || !totalEl) return

    if (carrito.length === 0) {
        lista.innerHTML = PosVista.VENTA_VACIA
        PosVista.total('Q0.00', 0)
        PosVista.botonCobrar({ ok: false, vacia: true })
        return
    }

    let granTotal = 0
    let hayErrorStock = false
    let listaHtml = ''

    carrito.forEach((item, index) => {
        const desc = Number(item.descuentoPorcentaje) || 0
        const precioEfectivo = window.VentaOffline.precioEfectivo(item)
        const subtotal = window.VentaOffline.subtotalLinea(item)
        granTotal += subtotal

        // 1. Stock base disponible total del producto
        const stockBaseTotal = Number(item.stockBase) || 0

        // 2. Stock reservado por OTROS ítems del mismo producto en el carrito
        const stockUsadoOtros = carrito
            .filter((i, idx) => i.productoId === item.productoId && idx !== index)
            .reduce((sum, i) => sum + (Number(i.cantidad) * Number(i.factorConversion)), 0)

        // 3. Stock disponible restante para esta línea
        const stockDisponibleRestante = Math.max(0, stockBaseTotal - stockUsadoOtros)

        // 4. Cantidad consumida en unidad base por esta línea
        const cantidadBaseRequerida = Number(item.cantidad) * Number(item.factorConversion)

        // 5. Validación de stock excedido
        const excedeStock = cantidadBaseRequerida > (stockDisponibleRestante + 0.0001) || Number(item.cantidad) <= 0
        if (excedeStock) {
            hayErrorStock = true
        }

        const presentacionesProducto = catalogo
            .filter(p => p.productos && p.productos.id === item.productoId)
            .map(p => ({
                id: p.id,
                nombre: p.nombre_presentacion,
                factor: Number(p.factor_conversion) || 1,
                precio: Number(p.precio_venta) || 0
            }))

        listaHtml += PosVista.renglon({
            item,
            index,
            opciones: presentacionesProducto,
            precioEfectivo,
            subtotal,
            descuento: desc > 0 ? window.VentaOffline.formatearPorcentaje(desc) : '',
            base: cantidadBaseRequerida,
            disponible: stockDisponibleRestante,
            excede: excedeStock
        })
    })

    lista.innerHTML = listaHtml

    const totalFormateado = granTotal.toLocaleString('es-GT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    PosVista.total(`Q${totalFormateado}`, carrito.length)
    PosVista.botonCobrar({ ok: !hayErrorStock })

    asignarEventosCarrito()
}

function asignarEventosCarrito() {
    const lista = document.getElementById('lista-carrito')
    if (!lista) return

    lista.querySelectorAll('.btn-restar').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.preventDefault()
            const idx = Number(btn.getAttribute('data-index'))
            const item = carrito[idx]
            if (item) {
                if (item.cantidad > 1) {
                    item.cantidad = Math.round((item.cantidad - 1) * 1000) / 1000
                } else {
                    solicitarEliminacionItemIndex(idx)
                }
                renderCarrito()
            }
        })
    })

    lista.querySelectorAll('.btn-sumar').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.preventDefault()
            const idx = Number(btn.getAttribute('data-index'))
            const item = carrito[idx]
            if (item) {
                item.cantidad = Math.round((item.cantidad + 1) * 1000) / 1000
                renderCarrito()
            }
        })
    })

    lista.querySelectorAll('.input-cantidad-item').forEach(input => {
        input.addEventListener('change', (e) => {
            const idx = Number(input.getAttribute('data-index'))
            cambiarCantidadDirecta(idx, e.target.value)
        })
    })

    lista.querySelectorAll('.select-presentacion-item').forEach(select => {
        select.addEventListener('change', (e) => {
            const idx = Number(select.getAttribute('data-index'))
            cambiarPresentacionItem(idx, e.target.value)
        })
    })

    lista.querySelectorAll('.btn-max-item').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.preventDefault()
            const idx = Number(btn.getAttribute('data-index'))
            venderTodoElDisponible(idx)
        })
    })

    lista.querySelectorAll('.btn-descuento-item').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.preventDefault()
            const idx = Number(btn.getAttribute('data-index'))
            const item = carrito[idx]
            if (item) solicitarDescuentoItem(item.presentacionId)
        })
    })

    lista.querySelectorAll('.btn-eliminar').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.preventDefault()
            const idx = Number(btn.getAttribute('data-index'))
            solicitarEliminacionItemIndex(idx)
        })
    })
}

let listaFincasCliente = []

// 5. Cargar Clientes y Fincas para Autocomplete Datalist
async function cargarClientesPOS() {
    if (listaClientesPOS.length === 0) {
        listaClientesPOS = await window.SyncCatalogo.obtenerClientesLocal()
        selectorCliente.ponerClientes(listaClientesPOS)
    }
    await garantizarCatalogoSincronizado()
    listaClientesPOS = await window.SyncCatalogo.obtenerClientesLocal()

    selectorCliente.ponerClientes(listaClientesPOS)
}

// Al elegir, reconocer o quitar el cliente
async function alCambiarCliente(clienteEncontrado) {
    const badgeCredito = document.getElementById('badge-credito-cliente')
    const datalistFincas = document.getElementById('datalist-fincas')

    fincaSeleccionadaId = null

    if (clienteEncontrado) {
        clienteSeleccionadoId = clienteEncontrado.id

        if (badgeCredito) {
            const limite = Number(clienteEncontrado.limite_credito) || 0
            const saldo = Number(clienteEncontrado.saldo_actual) || 0
            const disponible = Math.max(0, limite - saldo)

            badgeCredito.textContent = `Crédito disponible: Q${disponible.toFixed(2)}`
            badgeCredito.className = `badge ${disponible > 0 ? 'badge-ok' : 'badge-danger'}`
            badgeCredito.classList.remove('hidden')
        }

        // Cargar fincas del cliente para el datalist-fincas
        try {
            const { data: fincas } = await supabase
                .from('fincas')
                .select('*')
                .eq('cliente_id', clienteEncontrado.id)
                .order('nombre_finca', { ascending: true })

            if (clienteSeleccionadoId !== clienteEncontrado.id) return // ya se eligió otro cliente
            listaFincasCliente = fincas || []
            if (datalistFincas) {
                datalistFincas.innerHTML = listaFincasCliente.map(f => 
                    `<option value="${UI.esc(f.nombre_finca)}">${UI.esc(f.ubicacion || '')}</option>`
                ).join('')
            }
        } catch (err) {
            console.error("Error al cargar fincas de cliente:", err)
        }
    } else {
        clienteSeleccionadoId = null
        badgeCredito?.classList.add('hidden')
        listaFincasCliente = []
        if (datalistFincas) datalistFincas.innerHTML = ''
    }
}

const selectorCliente = window.ClientePOS.crearSelectorCliente({
    inputNit: document.getElementById('input-nit'),
    inputNombre: document.getElementById('input-cliente'),
    estadoEl: document.getElementById('cliente-estado'),
    supabase,
    alCambiar: alCambiarCliente
})

// Evento al escribir en input-finca
document.getElementById('input-finca')?.addEventListener('input', (e) => {
    const val = e.target.value.trim().toLowerCase()
    const fincaEncontrada = listaFincasCliente.find(f => (f.nombre_finca || '').toLowerCase() === val)
    if (fincaEncontrada) {
        fincaSeleccionadaId = fincaEncontrada.id
    } else {
        fincaSeleccionadaId = null
    }
})

// Selector de Método de Pago
function seleccionarTipoPago(tipo) {
    tipoPagoSeleccionado = tipo
    PosVista.marcarPago(tipo)
}

document.querySelectorAll('.btn-pago-opt').forEach(btn => {
    btn.addEventListener('click', () => seleccionarTipoPago(btn.getAttribute('data-tipo') || 'EFECTIVO'))
})

// 6. Flujo de Cobro y Registro de Venta
document.getElementById('btn-completar-venta')?.addEventListener('click', async () => {
    if (carrito.length === 0) return

    const btnCompletar = document.getElementById('btn-completar-venta')
    const textoOriginal = btnCompletar.innerHTML
    btnCompletar.innerHTML = 'Registrando venta…'
    btnCompletar.disabled = true

    try {
        const totalVenta = window.VentaOffline.totalCarrito(carrito)

        const enLinea = await window.Conexion.hayServidor(supabase)

        // Cliente escrito en los campos NIT/Nombre (se registra si es nuevo).
        let cliente
        try {
            cliente = await selectorCliente.resolver({ credito: tipoPagoSeleccionado === 'CREDITO', enLinea })
        } catch (err) {
            alert('' + err.message)
            return
        }
        const activeClienteId = cliente?.id || null

        // Finca: se auto-crea silenciosamente si no existe
        const inputFincaVal = document.getElementById('input-finca')?.value.trim() || ''

        let activeFincaId = fincaSeleccionadaId

        if (activeClienteId && !activeFincaId && inputFincaVal !== '' && enLinea) {
            const existFinca = listaFincasCliente.find(f => (f.nombre_finca || '').toLowerCase() === inputFincaVal.toLowerCase())
            if (existFinca) {
                activeFincaId = existFinca.id
            } else {
                try {
                    const { data: newFinca, error: errNewFinca } = await supabase
                        .from('fincas')
                        .insert([{ cliente_id: activeClienteId, nombre_finca: inputFincaVal }])
                        .select()
                        .single()

                    if (!errNewFinca && newFinca) {
                        activeFincaId = newFinca.id
                    }
                } catch (e) {
                    console.error("Auto-creación finca silenciosa error:", e)
                }
            }
        }

        // La venta se arma UNA vez, igual con o sin red (ver venta-offline.js):
        // un solo local_id para ticket, cola y servidor; precio cobrado; lotes
        // FEFO locales. Si algún lote está vencido se advierte (no se bloquea).
        const venta = await window.VentaOffline.construirVenta({
            carrito,
            clienteId: activeClienteId,
            cliente,
            fincaId: activeFincaId,
            tipoPago: tipoPagoSeleccionado
        })
        if (!window.VentaOffline.confirmarAdvertencias(venta)) return

        // VALIDACIÓN RÁPIDA DE CRÉDITO EN CLIENTE (evita un viaje de red innecesario;
        // la validación autoritativa de límite de crédito ocurre en el servidor dentro
        // de la RPC, con bloqueo de fila para evitar sobregiros por ventas concurrentes)
        if (tipoPagoSeleccionado === 'CREDITO' && !activeClienteId) {
            alert("No se puede realizar una venta a crédito a Consumidor Final.")
            btnCompletar.innerHTML = textoOriginal
            btnCompletar.disabled = false
            return
        }

        // Registrar la venta completa (cabecera + detalle + descuento de stock FEFO en el
        // Área de Venta) en UNA SOLA transacción atómica del lado del servidor. Si cualquier
        // ítem falla (p.ej. stock insuficiente), la RPC revierte TODO automáticamente — ya no
        // pueden quedar ventas "fantasma" registradas sin el stock correspondiente descontado.
        //
        // Sin sesión de Supabase (se entró sin internet) el servidor la rechazaría:
        // se guarda en la cola hasta que alguien inicie sesión con internet.
        let nuevaVentaId = null
        let enviada = false
        if (enLinea) {
            const { data } = await window.Conexion.conLimite(supabase.auth.getSession()).catch(() => ({ data: null }))
            const usuarioId = data?.session?.user?.id || null
            if (usuarioId) {
                enviada = true
                const resultado = await window.VentaOffline.registrarVentaEnLinea(venta, usuarioId)
                if (resultado.error && !resultado.sinRed) throw resultado.error
                nuevaVentaId = resultado.data
            }
        }

        // SIN INTERNET (o se cayó al enviar): la venta se guarda en la cola.
        if (!nuevaVentaId) {
            if (tipoPagoSeleccionado === 'CREDITO' && !activeClienteId) {
                alert("No se puede realizar una venta a crédito a Consumidor Final.")
                btnCompletar.innerHTML = textoOriginal
                btnCompletar.disabled = false
                return
            }

            // Validar límite de crédito con el saldo cacheado localmente: sin
            // esto la venta se cobraba y recién al sincronizar la RPC la
            // rechazaba por límite excedido (ya con la mercadería entregada).
            if (tipoPagoSeleccionado === 'CREDITO') {
                const cliLocal = listaClientesPOS.find(c => c.id === activeClienteId)
                if (cliLocal) {
                    const saldoActual = Number(cliLocal.saldo_actual) || 0
                    const limiteCredito = Number(cliLocal.limite_credito) || 0

                    // Si ya se envió, el servidor pudo haberla registrado: no
                    // rechazarla aquí o se cobraría otra vez.
                    if (!enviada && (saldoActual + totalVenta) > limiteCredito) {
                        const disponible = Math.max(0, limiteCredito - saldoActual)
                        alert(`Límite de crédito excedido para "${cliLocal.nombre}". Crédito disponible: Q${disponible.toFixed(2)}.`)
                        btnCompletar.innerHTML = textoOriginal
                        btnCompletar.disabled = false
                        return
                    }
                    // Reservar el crédito localmente para la siguiente venta offline
                    cliLocal.saldo_actual = saldoActual + totalVenta
                }
            }

            const localId = venta.local_id
            for (const item of carrito) {
                const pres = catalogo.find(p => p.id === item.presentacionId)
                if (pres && pres.productos) {
                    const cantidadBase = item.cantidad * item.factorConversion
                    pres.productos.stock_base = Math.max(0, Number(pres.productos.stock_base) - cantidadBase)
                    await window.SyncCatalogo.descontarStockLocal(pres.productos.id, cantidadBase)
                }
            }

            renderCatalogo(catalogo)

            // Encolar la venta completa (ver sync-queue.js) con el mismo
            // local_id del ticket.
            const cuandoSube = enLinea && !enviada
                ? 'Para enviarla, cierra sesión y vuelve a entrar con internet.'
                : 'Se sincronizará al recuperar internet.'
            await window.VentaOffline.encolarVenta(venta)
            actualizarStatusConexionUI()

            renderizarTicket(localId, [...carrito], totalVenta)
            vaciarCarrito()
            // La siguiente venta no debe heredar el NIT ni el tipo de pago de esta.
            selectorCliente.limpiar()
            seleccionarTipoPago('EFECTIVO')
            document.getElementById('input-finca').value = ''

            const modalExito = document.getElementById('modal-exito')
            const detalleExito = document.getElementById('mensaje-exito-detalle')
            if (detalleExito) {
                detalleExito.textContent = `La venta offline por Q${totalVenta.toFixed(2)} se guardó localmente. ${cuandoSube}`
            }
            modalExito?.classList.remove('hidden')
            btnCompletar.innerHTML = textoOriginal
            btnCompletar.disabled = true
            return
        }

        // Ticket y Éxito
        renderizarTicket(nuevaVentaId, [...carrito], totalVenta)
        vaciarCarrito()
        // La siguiente venta no debe heredar el NIT ni el tipo de pago de esta.
        selectorCliente.limpiar()
        seleccionarTipoPago('EFECTIVO')
        document.getElementById('input-finca').value = ''

        const modalExito = document.getElementById('modal-exito')
        const detalleExito = document.getElementById('mensaje-exito-detalle')
        if (detalleExito) {
            detalleExito.textContent = `Venta #${nuevaVentaId.slice(0, 8)} completada exitosamente. Total: Q${totalVenta.toFixed(2)}.`
        }
        modalExito?.classList.remove('hidden')

        refrescarTrasVenta()

    } catch (err) {
        console.error("Error al procesar la venta:", err)
        alert(`Error al completar la venta: ${err.message || err}`)
    } finally {
        btnCompletar.innerHTML = textoOriginal
        btnCompletar.disabled = carrito.length === 0
    }
})

// Ticket Térmico Render
function renderizarTicket(ventaId, cartItems, total) {
    const ticketContainer = document.getElementById('ticket-impresion')
    if (!ticketContainer) return

    const shortId = (ventaId || '').slice(0, 8).toUpperCase()
    const fechaHora = new Date().toLocaleString('es-GT')
    const cajeroDisplayNombre = cajeroNombreCompleto || document.getElementById('cajero-email')?.textContent || 'Usuario'
    const clienteObj = listaClientesPOS.find(c => c.id === clienteSeleccionadoId)
    const nombreClienteStr = clienteObj ? clienteObj.nombre : 'Consumidor Final (CF)'
    const nitClienteStr = clienteObj?.nit || 'CF'

    const totalForm = total.toLocaleString('es-GT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

    let filasHtml = ''
    cartItems.forEach(item => {
        const precioEfectivo = window.VentaOffline.precioEfectivo(item)
        const subtotal = window.VentaOffline.subtotalLinea(item)
        const subtotalForm = subtotal.toLocaleString('es-GT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
        
        filasHtml += `
            <div style="display: flex; justify-content: space-between; margin-bottom: 2px;">
                <span style="font-weight: bold;">${item.cantidad}x ${UI.esc(item.nombreProducto)}</span>
                <span>Q${subtotalForm}</span>
            </div>
            <div style="font-size: 10px; color: #444; margin-bottom: 4px; padding-left: 8px;">
                ${UI.esc(item.nombrePresentacion)} @ Q${precioEfectivo.toFixed(2)} c/u
            </div>
        `
    })

    ticketContainer.innerHTML = `
        <div style="text-align: center; border-bottom: 1px dashed #000; padding-bottom: 8px; margin-bottom: 8px;">
            <h2 style="font-size: 14px; font-weight: bold; margin: 0; text-transform: uppercase;">Agroservicio Campo Alto</h2>
            <p style="font-size: 10px; margin: 2px 0 0 0;">Terminal POS Vendedor</p>
        </div>

        <div style="font-size: 10px; border-bottom: 1px dashed #000; padding-bottom: 6px; margin-bottom: 8px;">
            <div><strong>Ticket No:</strong> #${shortId}</div>
            <div><strong>Fecha:</strong> ${fechaHora}</div>
            <div><strong>Atendido por:</strong> ${cajeroDisplayNombre}</div>
            <div><strong>Cliente:</strong> ${UI.esc(nombreClienteStr)} (NIT: ${UI.esc(nitClienteStr)})</div>
            <div><strong>Pago:</strong> ${tipoPagoSeleccionado}</div>
        </div>

        <div style="border-bottom: 1px dashed #000; padding-bottom: 8px; margin-bottom: 8px;">
            ${filasHtml}
        </div>

        <div style="text-align: right; border-bottom: 1px dashed #000; padding-bottom: 8px; margin-bottom: 8px;">
            <div style="font-size: 14px; font-weight: bold;">TOTAL: Q${totalForm}</div>
        </div>

        <div style="text-align: center; font-size: 10px; margin-top: 8px;">
            <p style="margin: 0; font-weight: bold;">*** Comprobante de Caja ***</p>
            <p style="margin: 2px 0 0 0;">¡Gracias por su compra!</p>
        </div>
    `
}

// 7. SISTEMA DE AUTORIZACIÓN DE SUPERVISOR (PIN RESTRICTED)
const modalPinSupervisor = document.getElementById('modal-pin-supervisor')
const modalPinContent = document.getElementById('modal-pin-content')
const formPinSupervisor = document.getElementById('form-pin-supervisor')
const inputPinSupervisor = document.getElementById('input-pin-supervisor')
const errorPinSupervisor = document.getElementById('error-pin-supervisor')
const descAccionPin = document.getElementById('desc-accion-pin')
const btnCancelarPin = document.getElementById('btn-cancelar-pin')
const btnAplicarDescuentoCart = document.getElementById('btn-aplicar-descuento-cart')

function mostrarToast(mensaje, tipo = 'success') {
    window.UI.aviso(mensaje, tipo)
}

function abrirModalPinSupervisor(accion, targetId, valor = null, descripcion = '') {
    if (!modalPinSupervisor) return

    modalPinSupervisor.setAttribute('data-action', accion)
    modalPinSupervisor.setAttribute('data-target', targetId || '')
    modalPinSupervisor.setAttribute('data-value', valor !== null ? String(valor) : '')

    if (descAccionPin) {
        descAccionPin.textContent = descripcion || 'Ingresa el PIN de 4 dígitos para autorizar la acción'
    }

    if (errorPinSupervisor) {
        errorPinSupervisor.classList.add('hidden')
    }

    if (inputPinSupervisor) {
        inputPinSupervisor.value = ''
    }

    modalPinSupervisor.classList.remove('hidden', 'opacity-0')
    modalPinSupervisor.classList.add('flex', 'opacity-100')

    setTimeout(() => {
        inputPinSupervisor?.focus()
    }, 100)
}

function cerrarModalPinSupervisor() {
    if (!modalPinSupervisor) return

    modalPinSupervisor.classList.add('hidden')
    modalPinSupervisor.classList.remove('flex', 'opacity-100')
    modalPinSupervisor.setAttribute('data-action', '')
    modalPinSupervisor.setAttribute('data-target', '')
    modalPinSupervisor.setAttribute('data-value', '')

    if (inputPinSupervisor) {
        inputPinSupervisor.value = ''
    }
}

function solicitarEliminacionItem(presentacionId) {
    const item = carrito.find(i => i.presentacionId === presentacionId)
    const nombreItem = item ? item.nombreProducto : 'el ítem'
    abrirModalPinSupervisor(
        'delete_item', 
        presentacionId, 
        null, 
        `Autorizar eliminación de "${nombreItem}" del carrito`
    )
}

async function solicitarDescuentoItem(presentacionId) {
    const item = carrito.find(i => i.presentacionId === presentacionId)
    if (!item) return

    const { precioEfectivo, porcentajeParaPrecio, formatearPorcentaje } = window.VentaOffline
    const precioNormal = Number(item.precioVenta) || 0
    const precioNuevo = await window.PosVista.pedirPrecio({
        titulo: 'Cambiar precio',
        detalle: `Precio normal de "${item.nombreProducto}" (${item.nombrePresentacion}): Q${precioNormal.toFixed(2)}`,
        etiqueta: 'Precio por unidad para el cliente',
        normal: precioNormal,
        actual: precioEfectivo(item),
        queEs: 'precio'
    })
    if (precioNuevo === null) return

    const pct = porcentajeParaPrecio(precioNormal, precioNuevo)
    abrirModalPinSupervisor(
        'discount_item',
        presentacionId,
        pct,
        `Autorizar "${item.nombreProducto}" a Q${precioNuevo.toFixed(2)} (normal Q${precioNormal.toFixed(2)}, descuento ${formatearPorcentaje(pct)}%)`
    )
}

async function solicitarDescuentoGlobal() {
    if (carrito.length === 0) {
        mostrarToast('Agrega productos a la venta antes de aplicar un descuento.', 'error')
        return
    }

    const { totalCarrito, totalNormal, porcentajeParaPrecio, formatearPorcentaje } = window.VentaOffline
    const normal = totalNormal(carrito)
    const totalNuevo = await window.PosVista.pedirPrecio({
        titulo: 'Descuento a toda la venta',
        detalle: `Total normal del carrito: Q${normal.toFixed(2)}`,
        etiqueta: 'Total final para el cliente',
        normal,
        actual: totalCarrito(carrito),
        queEs: 'total'
    })
    if (totalNuevo === null) return

    abrirModalPinSupervisor(
        'discount_global',
        'cart',
        totalNuevo,
        `Autorizar la venta por un total de Q${totalNuevo.toFixed(2)} (normal Q${normal.toFixed(2)}, descuento ${formatearPorcentaje(porcentajeParaPrecio(normal, totalNuevo))}%)`
    )
}

function eliminarDelCarritoDirecto(presentacionId) {
    carrito = carrito.filter(item => item.presentacionId !== presentacionId)
    renderCarrito()
}

// Form PIN Submit Engine
if (formPinSupervisor) {
    formPinSupervisor.addEventListener('submit', async (e) => {
        e.preventDefault()

        const inputPin = inputPinSupervisor ? inputPinSupervisor.value.trim() : ''

        if (!inputPin || inputPin.length !== 4 || !/^\d+$/.test(inputPin)) {
            if (errorPinSupervisor) {
                errorPinSupervisor.textContent = 'El PIN lleva exactamente 4 números.'
                errorPinSupervisor.classList.remove('hidden')
            }
            if (modalPinContent) {
                modalPinContent.classList.remove('animate-shake')
                void modalPinContent.offsetWidth
                modalPinContent.classList.add('animate-shake')
            }
            return
        }

        const btnAutorizar = document.getElementById('btn-autorizar-pin')
        const textoOriginal = btnAutorizar ? btnAutorizar.innerHTML : 'Autorizar'
        if (btnAutorizar) {
            btnAutorizar.disabled = true
            btnAutorizar.innerHTML = 'Validando…'
        }

        try {
            const { data: isValid, error } = await supabase.rpc('validar_pin_supervisor', { p_pin: inputPin })

            if (error) {
                console.error("Error al validar PIN de supervisor:", error)
                throw error
            }

            if (isValid === true) {
                const accion = modalPinSupervisor.getAttribute('data-action')
                const targetId = modalPinSupervisor.getAttribute('data-target')
                const valor = modalPinSupervisor.getAttribute('data-value')

                cerrarModalPinSupervisor()

                if (accion === 'delete_item') {
                    eliminarDelCarritoDirecto(targetId)
                } else if (accion === 'discount_item') {
                    const item = carrito.find(i => i.presentacionId === targetId)
                    if (item) {
                        item.descuentoPorcentaje = parseFloat(valor) || 0
                        renderCarrito()
                    }
                } else if (accion === 'discount_global') {
                    const porcentajes = window.VentaOffline.porcentajesParaTotal(carrito, parseFloat(valor) || 0)
                    carrito.forEach((item, i) => {
                        item.descuentoPorcentaje = porcentajes[i]
                    })
                    renderCarrito()
                }

                mostrarToast("Autorizado por administración", "success")

            } else {
                if (inputPinSupervisor) {
                    inputPinSupervisor.value = ''
                }
                if (errorPinSupervisor) {
                    errorPinSupervisor.textContent = 'PIN incorrecto. Intenta de nuevo.'
                    errorPinSupervisor.classList.remove('hidden')
                }
                if (modalPinContent) {
                    modalPinContent.classList.remove('animate-shake')
                    void modalPinContent.offsetWidth
                    modalPinContent.classList.add('animate-shake')
                }
                setTimeout(() => inputPinSupervisor?.focus(), 150)
            }
        } catch (err) {
            console.error("Excepción en validación de PIN:", err)
            if (errorPinSupervisor) {
                errorPinSupervisor.textContent = 'Error al verificar PIN. Verifique su conexión.'
                errorPinSupervisor.classList.remove('hidden')
            }
        } finally {
            if (btnAutorizar) {
                btnAutorizar.disabled = false
                btnAutorizar.innerHTML = textoOriginal
            }
        }
    })
}

if (btnCancelarPin) {
    btnCancelarPin.addEventListener('click', cerrarModalPinSupervisor)
}

if (btnAplicarDescuentoCart) {
    btnAplicarDescuentoCart.addEventListener('click', solicitarDescuentoGlobal)
}

// Listeners Modal Exito
document.getElementById('btn-imprimir-ticket')?.addEventListener('click', () => {
    window.print()
    document.getElementById('modal-exito')?.classList.add('hidden')
})

document.getElementById('btn-nueva-venta')?.addEventListener('click', () => {
    document.getElementById('modal-exito')?.classList.add('hidden')
    document.getElementById('input-busqueda')?.focus()
})

// Inicializar la aplicación POS
document.addEventListener('DOMContentLoaded', () => {
    validarSesion()
})
