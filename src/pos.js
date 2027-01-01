const { createClient } = window.supabase

const supabaseUrl = 'https://tioqayfuqigkrakxlecx.supabase.co'
const supabaseKey = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InRpb3FheWZ1cWlna3Jha3hsZWN4Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODYxNTE5NDksImV4cCI6MjEwMTcyNzk0OX0.HD_36_xe7Ms7_K0hefJ_H3vKx1SPnmvMeML55kcINUI'
const supabase = createClient(supabaseUrl, supabaseKey)

// Estado Global de la App POS
let catalogo = []
let carrito = []
let listaClientesPOS = []
let clienteSeleccionadoId = null
let fincaSeleccionadaId = null
let tipoPagoSeleccionado = 'EFECTIVO'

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

// Indicador visible de operaciones offline aún sin sincronizar (no queda
// solo en un console.error invisible: se ve cuántas quedan pendientes en
// la cola de ESTE dispositivo -- ver sync-queue.js).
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
        mostrarToast(`Sincronización: ${detail.procesadas} venta(s)/ajuste(s) offline guardado(s) en la nube.`)
    }
    if (detail.fallidasDefinitivas > 0) {
        alert(`${detail.fallidasDefinitivas} operación(es) offline NO se pudieron sincronizar (requieren revisión del administrador).`)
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

// Sincroniza presentaciones+stock+clientes contra Supabase (Fase 3, ver
// sync-catalogo.js) una sola vez aunque cargarCatalogo() y
// cargarClientesPOS() se disparen juntos (Promise.all) -- ambos esperan
// esta misma promesa en vez de sincronizar cada uno por su lado.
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

// 1. Guard de Autenticación
async function validarSesion() {
    const datos = await window.AuthGuard.requireSession(supabase)
    if (!datos) return

    const cajeroEmail = document.getElementById('cajero-email') || document.getElementById('user-email') || document.getElementById('admin-email') || document.getElementById('usuario-info')
    if (cajeroEmail) {
        cajeroEmail.textContent = datos.nombre_completo || datos.email
    }

    actualizarStatusConexionUI()

    await Promise.all([
        cargarCatalogo(),
        cargarClientesPOS()
    ])
}

// Cargar Lista de Clientes para el POS
async function cargarClientesPOS() {
    if (listaClientesPOS.length === 0) {
        listaClientesPOS = await window.SyncCatalogo.obtenerClientesLocal()
        selectorCliente.ponerClientes(listaClientesPOS)
    }
    await garantizarCatalogoSincronizado()
    listaClientesPOS = await window.SyncCatalogo.obtenerClientesLocal()
    selectorCliente.ponerClientes(listaClientesPOS)
}

// Listener para Cambio de Cliente
async function alCambiarCliente(cli) {
    const clienteId = cli?.id || null
    clienteSeleccionadoId = clienteId
    fincaSeleccionadaId = null

    const containerFinca = document.getElementById('container-finca')
    const selectFinca = document.getElementById('select-finca')
    const badgeCredito = document.getElementById('badge-credito-cliente')

    if (clienteId) {
        containerFinca?.classList.remove('hidden')
        if (badgeCredito) {
            const saldoFmt = Number(cli.saldo_actual).toFixed(2)
            const limiteFmt = Number(cli.limite_credito).toFixed(2)
            badgeCredito.textContent = `Debe Q${saldoFmt} de Q${limiteFmt}`
            badgeCredito.className = `badge ${Number(cli.saldo_actual) >= Number(cli.limite_credito) ? 'badge-danger' : 'badge-ok'}`
            badgeCredito.classList.remove('hidden')
        }

        await cargarFincasDelClientePOS(clienteId)
    } else {
        containerFinca?.classList.add('hidden')
        badgeCredito?.classList.add('hidden')
        if (selectFinca) selectFinca.innerHTML = '<option value="">Sin finca específica</option>'

        if (tipoPagoSeleccionado === 'CREDITO') {
            actualizarSeleccionTipoPago('EFECTIVO')
        }
    }
}

const selectorCliente = window.ClientePOS.crearSelectorCliente({
    inputNit: document.getElementById('input-nit'),
    inputNombre: document.getElementById('input-cliente'),
    estadoEl: document.getElementById('cliente-estado'),
    supabase,
    alCambiar: alCambiarCliente
})

// Listener para Cambio de Finca
document.getElementById('select-finca')?.addEventListener('change', (e) => {
    fincaSeleccionadaId = e.target.value || null
})

// Cargar Fincas del Cliente Seleccionado
async function cargarFincasDelClientePOS(clienteId) {
    const selectFinca = document.getElementById('select-finca')
    if (!selectFinca) return

    if (!navigator.onLine) {
        selectFinca.innerHTML = '<option value="">Sin finca específica (Offline)</option>'
        return
    }

    selectFinca.innerHTML = '<option value="">Cargando fincas...</option>'

    try {
        const { data: fincas, error } = await supabase
            .from('fincas')
            .select('*')
            .eq('cliente_id', clienteId)
            .order('nombre_finca', { ascending: true })

        if (error) throw error
        if (clienteSeleccionadoId !== clienteId) return // ya se eligió otro cliente

        selectFinca.innerHTML = '<option value="">Sin finca específica</option>'
        if (fincas && fincas.length > 0) {
            fincas.forEach(f => {
                const opt = document.createElement('option')
                opt.value = f.id
                opt.textContent = `${f.nombre_finca} (${f.tipo_explotacion || 'General'})`
                selectFinca.appendChild(opt)
            })
        }
    } catch (err) {
        console.error("Error al cargar fincas:", err)
        selectFinca.innerHTML = '<option value="">Sin finca específica</option>'
    }
}

// Botones Opción Tipo de Pago
document.querySelectorAll('.btn-pago-opt').forEach(btn => {
    btn.addEventListener('click', () => {
        const tipo = btn.getAttribute('data-tipo')
        
        if (tipo === 'CREDITO' && !clienteSeleccionadoId) {
            alert("Para realizar una venta a crédito debes seleccionar un cliente registrado.")
            return
        }

        actualizarSeleccionTipoPago(tipo)
    })
})

function actualizarSeleccionTipoPago(tipo) {
    tipoPagoSeleccionado = tipo
    PosVista.marcarPago(tipo)
}

// 2. Cargar Catálogo de Presentaciones Disponibles (ÚNICAMENTE STOCK ÁREA DE VENTA)
async function cargarCatalogo() {
    const grid = document.getElementById('grid-productos')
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

// Renderizar las tarjetas del catálogo
// ─────────────────────────────────────────────────────────────────────────────
// renderCatalogo ─ agrupa presentaciones por producto_id
// Muestra 1 tarjeta por producto. Si tiene >1 presentación abre modal rápido.
// ─────────────────────────────────────────────────────────────────────────────
function renderCatalogo(items) {
    const grid = document.getElementById('grid-productos')
    grid.innerHTML = ''

    if (!items || items.length === 0) {
        grid.innerHTML = PosVista.mensajeCatalogo('Ningún producto con existencia', 'Prueba con otro nombre o código, o traslada existencia al Área de Venta.')
        return
    }

    // 1. Agrupar presentaciones por producto_id
    const grupos = new Map()   // Map<productoId, { prod, presentaciones[] }>
    items.forEach(pres => {
        const prod = pres.productos
        if (!grupos.has(prod.id)) {
            grupos.set(prod.id, { prod, presentaciones: [] })
        }
        grupos.get(prod.id).presentaciones.push(pres)
    })

    // 2. Renderizar una tarjeta por grupo
    grid.innerHTML = [...grupos.values()].map(PosVista.ficha).join('')

    // 3. Asignar eventos
    grid.querySelectorAll('.btn-agregar-carrito').forEach(btn => {
        btn.addEventListener('click', () => {
            const prodId = btn.getAttribute('data-producto-id')
            const grupo = grupos.get(prodId)
            if (!grupo) return

            if (grupo.presentaciones.length === 1) {
                // Agregar directo sin modal
                agregarAlCarrito(grupo.presentaciones[0])
            } else {
                // Abrir modal de selección de presentación
                abrirModalPresentacionesPOS(grupo.prod, grupo.presentaciones)
            }
        })
    })
}

function abrirModalPresentacionesPOS(prod, presentaciones) {
    PosVista.elegirPresentacion(prod, presentaciones, agregarAlCarrito)
}

// 3. Filtro de Búsqueda en tiempo real (opera sobre grupos de productos)
const inputBusqueda = document.getElementById('input-busqueda')
// Espera una pausa al escribir antes de redibujar: recrear todas las
// tarjetas en cada tecla bloqueaba la página con catálogos grandes.
const ESPERA_BUSQUEDA_MS = 150
let temporizadorBusqueda = null

inputBusqueda?.addEventListener('input', () => {
    clearTimeout(temporizadorBusqueda)
    temporizadorBusqueda = setTimeout(filtrarCatalogo, ESPERA_BUSQUEDA_MS)
})

function filtrarCatalogo() {
    const query = inputBusqueda.value.toLowerCase().trim()
    if (!query) {
        renderCatalogo(catalogo)
        return
    }

    const filtrados = catalogo.filter(pres => {
        const prod = pres.productos
        return (
            (prod.nombre || '').toLowerCase().includes(query) ||
            (prod.codigo_barras || '').toLowerCase().includes(query) ||
            (pres.nombre_presentacion || '').toLowerCase().includes(query) ||
            (prod.categoria || '').toLowerCase().includes(query)
        )
    })

    renderCatalogo(filtrados)
}

PosVista.alPresionarEnter(inputBusqueda, filtrarCatalogo)

// 4. Gestión del Carrito
function agregarAlCarrito(presItem) {
    const prod = presItem.productos
    const factor = Number(presItem.factor_conversion) || 1
    const stockBaseTotal = Number(prod.stock_base) || 0

    // Calcular cuánto stock base de este mismo producto ya está reservado en el carrito
    const stockBaseUsado = carrito
        .filter(item => item.productoId === prod.id)
        .reduce((sum, item) => sum + (Number(item.cantidad) * Number(item.factorConversion)), 0)

    // Si agregamos 1 más de esta presentación, requerimos `factor` adicional
    if ((stockBaseUsado + factor) > stockBaseTotal) {
        alert(`Stock insuficiente. El stock base disponible de "${prod.nombre}" es de ${stockBaseTotal.toFixed(2)} ${prod.unidad_base}.`)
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
            factorConversion: factor,
            unidadBase: prod.unidad_base,
            stockBase: stockBaseTotal,
            precioVenta: Number(presItem.precio_venta) || 0,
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

// Renderizar el carrito de compras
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
        const descPct = Number(item.descuentoPorcentaje) || 0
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

        // Obtener presentaciones disponibles de este producto desde el catálogo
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
            descuento: descPct > 0 ? window.VentaOffline.formatearPorcentaje(descPct) : '',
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

    // Botón Restar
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

    // Botón Sumar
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

    // Input Cantidad Decimal Directo
    lista.querySelectorAll('.input-cantidad-item').forEach(input => {
        input.addEventListener('change', (e) => {
            const idx = Number(input.getAttribute('data-index'))
            cambiarCantidadDirecta(idx, e.target.value)
        })
    })

    // Dropdown Presentación Item
    lista.querySelectorAll('.select-presentacion-item').forEach(select => {
        select.addEventListener('change', (e) => {
            const idx = Number(select.getAttribute('data-index'))
            cambiarPresentacionItem(idx, e.target.value)
        })
    })

    // Botón "⚡ Max"
    lista.querySelectorAll('.btn-max-item').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.preventDefault()
            const idx = Number(btn.getAttribute('data-index'))
            venderTodoElDisponible(idx)
        })
    })

    // Botón Descuento
    lista.querySelectorAll('.btn-descuento-item').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.preventDefault()
            const idx = Number(btn.getAttribute('data-index'))
            const item = carrito[idx]
            if (item) solicitarDescuentoItem(item.presentacionId)
        })
    })

    // Botón Eliminar
    lista.querySelectorAll('.btn-eliminar').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.preventDefault()
            const idx = Number(btn.getAttribute('data-index'))
            solicitarEliminacionItemIndex(idx)
        })
    })
}

function solicitarEliminacionItemIndex(index) {
    const item = carrito[index]
    if (!item) return

    if (item.descuentoPorcentaje && item.descuentoPorcentaje > 0) {
        // El descuento se autorizó con PIN: quitar el renglón también lo pide.
        solicitarEliminacionItem(item.presentacionId)
    } else {
        carrito.splice(index, 1)
        renderCarrito()
    }
}

// 5. Flujo de Cobro y Finalización de Venta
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

        // La venta se arma UNA vez, igual con o sin red (ver venta-offline.js):
        // un solo local_id para ticket, cola y servidor; precio cobrado; lotes
        // FEFO locales. Si algún lote está vencido se advierte (no se bloquea).
        const venta = await window.VentaOffline.construirVenta({
            carrito,
            clienteId: cliente?.id,
            cliente,
            fincaId: fincaSeleccionadaId,
            tipoPago: tipoPagoSeleccionado
        })
        if (!window.VentaOffline.confirmarAdvertencias(venta)) return

        // VALIDACIÓN RÁPIDA DE CRÉDITO EN CLIENTE (evita un viaje de red innecesario;
        // la validación autoritativa de límite de crédito ocurre en el servidor dentro
        // de la RPC, con bloqueo de fila para evitar sobregiros por ventas concurrentes)
        if (tipoPagoSeleccionado === 'CREDITO' && !clienteSeleccionadoId) {
            alert("No se puede realizar una venta a crédito a Consumidor Final. Selecciona un cliente registrado.")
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
            if (tipoPagoSeleccionado === 'CREDITO') {
                if (!clienteSeleccionadoId) {
                    alert("No se puede realizar una venta a crédito a Consumidor Final. Selecciona un cliente registrado.")
                    btnCompletar.innerHTML = textoOriginal
                    btnCompletar.disabled = false
                    return
                }

                const cliLocal = listaClientesPOS.find(c => c.id === clienteSeleccionadoId)
                if (cliLocal) {
                    const saldoActual = Number(cliLocal.saldo_actual) || 0
                    const limiteCredito = Number(cliLocal.limite_credito) || 0

                    // Si ya se envió, el servidor pudo haberla registrado: no
                    // rechazarla aquí o se cobraría otra vez.
                    if (!enviada && (saldoActual + totalVenta) > limiteCredito) {
                        const disponible = Math.max(0, limiteCredito - saldoActual)
                        const disponibleFmt = disponible.toLocaleString('es-GT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
                        alert(`Límite de crédito excedido para "${cliLocal.nombre}". Crédito disponible: Q${disponibleFmt}.`)
                        btnCompletar.innerHTML = textoOriginal
                        btnCompletar.disabled = false
                        return
                    }
                    // Actualizar saldo localmente
                    cliLocal.saldo_actual = saldoActual + totalVenta
                }
            }

            const localId = venta.local_id

            // Descontar stock localmente: en memoria (para refrescar la
            // grilla ya mismo) y en IndexedDB (para que sobreviva un
            // recargo de página antes de sincronizar con Supabase).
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

            // Generar ticket con marca de agua offline
            const itemsParaTicket = [...carrito]
            renderizarTicket(localId, itemsParaTicket, totalVenta, true)

            vaciarCarrito()
            // La siguiente venta no debe heredar el NIT de este cliente.
            selectorCliente.limpiar()

            const modalExito = document.getElementById('modal-exito')
            const detalleExito = document.getElementById('mensaje-exito-detalle')
            if (detalleExito) {
                const totalForm = totalVenta.toLocaleString('es-GT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
                detalleExito.textContent = `La venta offline por Q${totalForm} se guardó localmente. ${cuandoSube}`
            }
            modalExito?.classList.remove('hidden')

            btnCompletar.innerHTML = textoOriginal
            btnCompletar.disabled = true
            return
        }

        // Éxito: generar ticket de impresión, limpiar carrito y actualizar vistas
        const itemsParaTicket = [...carrito]
        renderizarTicket(nuevaVentaId, itemsParaTicket, totalVenta)

        vaciarCarrito()
        // La siguiente venta no debe heredar el NIT de este cliente.
        selectorCliente.limpiar()
        refrescarTrasVenta()

        const modalExito = document.getElementById('modal-exito')
        const detalleExito = document.getElementById('mensaje-exito-detalle')
        if (detalleExito) {
            const totalForm = totalVenta.toLocaleString('es-GT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
            detalleExito.textContent = `La venta por Q${totalForm} (#${nuevaVentaId.substring(0, 8)}) se procesó correctamente.`
        }
        modalExito?.classList.remove('hidden')

    } catch (err) {
        console.error("Error al procesar la venta:", err)
        alert("Error al procesar la venta: " + (err.message || err))
    } finally {
        btnCompletar.innerHTML = textoOriginal
        btnCompletar.disabled = carrito.length === 0
    }
})

// 6. Generar HTML para Ticket Térmico de Impresión (80mm / 58mm)
function renderizarTicket(ventaId, cartItems, totalAmount, pendiente = false) {
    const ticketContainer = document.getElementById('ticket-impresion')
    if (!ticketContainer) return

    const shortId = ventaId ? ventaId.substring(0, 8) : '--------'
    const fechaHora = new Date().toLocaleString('es-GT', {
        dateStyle: 'medium',
        timeStyle: 'short'
    })

    const cajeroEmail = document.getElementById('cajero-email')?.textContent || 'Vendedor'
    const totalForm = totalAmount.toLocaleString('es-GT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

    const clienteObj = listaClientesPOS.find(c => c.id === clienteSeleccionadoId)
    const nombreClienteStr = clienteObj ? clienteObj.nombre : 'Consumidor Final (CF)'
    const nitClienteStr = clienteObj ? (clienteObj.nit || 'CF') : 'CF'

    const watermarkHtml = pendiente
        ? `<div style="text-align: center; color: red; border: 2px dashed red; padding: 6px; font-weight: bold; font-size: 11px; margin-bottom: 10px;">
             ** VENTA PENDIENTE DE SINCRONIZAR **
           </div>`
        : ''

    let filasItemsHtml = ''
    cartItems.forEach(item => {
        const precioEfectivo = window.VentaOffline.precioEfectivo(item)
        const subtotal = window.VentaOffline.subtotalLinea(item)
        const subtotalForm = subtotal.toLocaleString('es-GT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

        filasItemsHtml += `
            <div style="display: flex; justify-content: space-between; margin-bottom: 3px;">
                <span style="font-weight: bold;">${item.cantidad}x ${UI.esc(item.nombreProducto)}</span>
                <span>Q${subtotalForm}</span>
            </div>
            <div style="font-size: 10px; color: #333; margin-bottom: 5px; padding-left: 10px;">
                ${UI.esc(item.nombrePresentacion)} @ Q${precioEfectivo.toFixed(2)} c/u
            </div>
        `
    })

    ticketContainer.innerHTML = `
        ${watermarkHtml}
        <div style="text-align: center; border-bottom: 1px dashed #000; padding-bottom: 8px; margin-bottom: 8px;">
            <h2 style="font-size: 14px; font-weight: bold; margin: 0; text-transform: uppercase;">Agrovet Campo Alto</h2>
            <p style="font-size: 10px; margin: 2px 0 0 0;">Fray Bartolomé de las Casas, Alta Verapaz</p>
            <p style="font-size: 10px; margin: 1px 0 0 0;">Tel: (502) 7700-0000</p>
        </div>

        <div style="font-size: 10px; border-bottom: 1px dashed #000; padding-bottom: 6px; margin-bottom: 8px;">
            <div><strong>Ticket No:</strong> #${shortId}</div>
            <div><strong>Fecha:</strong> ${fechaHora}</div>
            <div><strong>Atendido por:</strong> ${cajeroEmail}</div>
            <div><strong>Cliente:</strong> ${UI.esc(nombreClienteStr)} (NIT: ${UI.esc(nitClienteStr)})</div>
            <div><strong>Pago:</strong> ${tipoPagoSeleccionado}</div>
        </div>

        <div style="border-bottom: 1px dashed #000; padding-bottom: 8px; margin-bottom: 8px;">
            ${filasItemsHtml}
        </div>

        <div style="text-align: right; border-bottom: 1px dashed #000; padding-bottom: 8px; margin-bottom: 8px;">
            <div style="font-size: 14px; font-weight: font-extrabold;">TOTAL A PAGAR: Q${totalForm}</div>
        </div>

        <div style="text-align: center; font-size: 10px; margin-top: 10px;">
            <p style="margin: 0; font-weight: bold;">*** Comprobante Interno de Venta ***</p>
            <p style="margin: 3px 0 0 0;">¡Gracias por su preferencia y confianza!</p>
        </div>
    `
}

// 7. La sincronización de ventas/ajustes pendientes ahora vive en
// sync-queue.js (Fase 4) -- se dispara sola al reconectar en cualquier
// página, no solo en el POS. El listener de 'sync-queue:completado' más
// arriba se encarga de refrescar esta UI cuando termina.

// 8. Acciones del Modal de Exito (Imprimir / Nueva Venta)
document.getElementById('btn-imprimir-ticket')?.addEventListener('click', () => {
    window.print()
    document.getElementById('modal-exito')?.classList.add('hidden')
})

document.getElementById('btn-nueva-venta')?.addEventListener('click', () => {
    document.getElementById('modal-exito')?.classList.add('hidden')
    document.getElementById('input-busqueda')?.focus()
})

// ========================================================
// SISTEMA DE AUTORIZACIÓN DE SUPERVISOR (PIN RESTRICTED)
// ========================================================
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

// Abrir modal PIN con contexto de acción
function abrirModalPinSupervisor(accion, targetId, valor = null, descripcion = '') {
    if (!modalPinSupervisor) return

    modalPinSupervisor.setAttribute('data-action', accion)
    modalPinSupervisor.setAttribute('data-target', targetId || '')
    modalPinSupervisor.setAttribute('data-value', valor !== null ? String(valor) : '')

    if (descAccionPin) {
        descAccionPin.textContent = descripcion || 'Ingresa el PIN de 4 dígitos para autorizar la acción restringida'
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

// Cerrar modal PIN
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

// Interceptar acción: Eliminar ítem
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

// Interceptar acción: Aplicar descuento a un ítem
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

// Interceptar acción: Aplicar descuento global al carrito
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

// Ejecución directa de eliminación tras PIN correcto
function eliminarDelCarritoDirecto(presentacionId) {
    carrito = carrito.filter(item => item.presentacionId !== presentacionId)
    renderCarrito()
}

// Procesar Submit del Formulario PIN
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
            // Invocar RPC en Supabase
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

                // Ejecutar acción pendiente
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

                // Toast de éxito
                mostrarToast("Autorizado por administración", "success")

            } else {
                // PIN Incorrecto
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

document.getElementById('btn-logout')?.addEventListener('click', async () => {
    await window.AuthGuard.cerrarSesion(supabase)
    window.location.href = 'index.html'
})

// Inicializar la aplicación POS
validarSesion()
