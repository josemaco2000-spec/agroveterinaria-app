const { createClient } = window.supabase

const supabaseUrl = 'https://tioqayfuqigkrakxlecx.supabase.co'
const supabaseKey = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InRpb3FheWZ1cWlna3Jha3hsZWN4Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODYxNTE5NDksImV4cCI6MjEwMTcyNzk0OX0.HD_36_xe7Ms7_K0hefJ_H3vKx1SPnmvMeML55kcINUI'
const supabase = createClient(supabaseUrl, supabaseKey)

// Estado Global
let currentUserId = null
let ventasEfectivoTotal = 0

// 1. Guard de Autenticación
async function validarSesion() {
    const datos = await window.AuthGuard.requireSession(supabase)
    if (!datos) return

    currentUserId = datos.user_id

    const nombreUsuario = datos.nombre_completo || datos.email
    const cajeroEmail = document.getElementById('cajero-email') || document.getElementById('user-email') || document.getElementById('admin-email') || document.getElementById('usuario-info')
    if (cajeroEmail) {
        cajeroEmail.textContent = nombreUsuario
    }

    await cargarVentasDelDia()
}

// 2. Cargar Ventas del Día
async function cargarVentasDelDia() {
    try {
        const ahora = new Date()
        const inicioHoy = new Date(ahora.getFullYear(), ahora.getMonth(), ahora.getDate()).toISOString()

        // Solo EFECTIVO entra a la gaveta: crédito y transferencia no se
        // cuentan en billetes y generaban un faltante falso en el cierre.
        // tipo_pago NULL = ventas anteriores a la columna (default EFECTIVO).
        const { data: ventas, error } = await supabase
            .from('ventas')
            .select('total')
            .gte('fecha_venta', inicioHoy)
            .or('tipo_pago.eq.EFECTIVO,tipo_pago.is.null')

        if (error) throw error

        ventasEfectivoTotal = (ventas || []).reduce((sum, v) => sum + (Number(v.total) || 0), 0)

        const ventasFormatted = ventasEfectivoTotal.toLocaleString('es-GT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
        document.getElementById('ventas-sistema').textContent = `Q${ventasFormatted}`
        document.getElementById('resumen-ventas').textContent = `Q${ventasFormatted}`

        recalcularTotales()

    } catch (err) {
        console.error("Error al cargar ventas del día:", err)
        document.getElementById('ventas-sistema').textContent = "Q0.00"
        // Sin este aviso el cuadre se vería correcto con las ventas en cero.
        UI.aviso('No se pudieron consultar las ventas de hoy: el monto esperado no las incluye.', 'error')
    }
}

// 3. Calculadora de Denominaciones
function calcularSubtotalesDenominaciones() {
    const d200 = (parseInt(document.getElementById('den-200')?.value) || 0) * 200
    const d100 = (parseInt(document.getElementById('den-100')?.value) || 0) * 100
    const d50 = (parseInt(document.getElementById('den-50')?.value) || 0) * 50
    const d20 = (parseInt(document.getElementById('den-20')?.value) || 0) * 20
    const d10 = (parseInt(document.getElementById('den-10')?.value) || 0) * 10
    const d5 = (parseInt(document.getElementById('den-5')?.value) || 0) * 5
    const d1 = (parseInt(document.getElementById('den-1')?.value) || 0) * 1
    const dMonedas = parseFloat(document.getElementById('den-monedas')?.value) || 0

    document.getElementById('sub-200').textContent = `Q${d200.toFixed(2)}`
    document.getElementById('sub-100').textContent = `Q${d100.toFixed(2)}`
    document.getElementById('sub-50').textContent = `Q${d50.toFixed(2)}`
    document.getElementById('sub-20').textContent = `Q${d20.toFixed(2)}`
    document.getElementById('sub-10').textContent = `Q${d10.toFixed(2)}`
    document.getElementById('sub-5').textContent = `Q${d5.toFixed(2)}`
    document.getElementById('sub-1').textContent = `Q${d1.toFixed(2)}`
    document.getElementById('sub-monedas').textContent = `Q${dMonedas.toFixed(2)}`

    const totalRealContado = d200 + d100 + d50 + d20 + d10 + d5 + d1 + dMonedas

    const inputMontoReal = document.getElementById('monto-real')
    if (inputMontoReal) {
        inputMontoReal.value = totalRealContado.toFixed(2)
    }

    recalcularTotales()
}

// Escuchar cambios en los inputs de denominación
document.querySelectorAll('.den-input').forEach(input => {
    input.addEventListener('input', calcularSubtotalesDenominaciones)
})

document.getElementById('monto-inicial')?.addEventListener('input', recalcularTotales)
document.getElementById('monto-real')?.addEventListener('input', recalcularTotales)

// 4. Recalcular Esperado vs Real y Diferencia
function recalcularTotales() {
    const montoInicial = parseFloat(document.getElementById('monto-inicial')?.value) || 0
    const montoReal = parseFloat(document.getElementById('monto-real')?.value) || 0

    const montoEsperado = montoInicial + ventasEfectivoTotal
    const diferencia = montoReal - montoEsperado

    // Actualizar etiquetas
    const fmt = num => num.toLocaleString('es-GT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    
    document.getElementById('resumen-inicial').textContent = `Q${fmt(montoInicial)}`
    document.getElementById('monto-esperado').textContent = `Q${fmt(montoEsperado)}`
    document.getElementById('resumen-monto-real').textContent = `Q${fmt(montoReal)}`
    document.getElementById('diferencia-monto').textContent = `Q${fmt(Math.abs(diferencia))}`

    // Formatear Badge e Indicador de Discrepancia
    const badgeDif = document.getElementById('badge-diferencia')
    const textDif = document.getElementById('diferencia-monto')

    if (Math.abs(diferencia) < 0.01) {
        badgeDif.textContent = 'Cuadra'
        badgeDif.className = 'badge badge-ok mt-1'
        textDif.className = 'text-2xl font-semibold text-ok'
    } else if (diferencia < 0) {
        badgeDif.textContent = 'Faltante'
        badgeDif.className = 'badge badge-danger mt-1'
        textDif.className = 'text-2xl font-semibold text-danger'
    } else {
        badgeDif.textContent = 'Sobrante'
        badgeDif.className = 'badge badge-info mt-1'
        textDif.className = 'text-2xl font-semibold text-info'
    }
}

// 5. Guardar Cierre de Caja
document.getElementById('btn-guardar-cierre')?.addEventListener('click', async () => {
    const btnGuardar = document.getElementById('btn-guardar-cierre')
    const textoOrig = btnGuardar.innerHTML
    btnGuardar.innerHTML = 'Guardando…'
    btnGuardar.disabled = true

    const montoInicial = parseFloat(document.getElementById('monto-inicial').value) || 0
    const montoReal = parseFloat(document.getElementById('monto-real').value) || 0
    const montoEsperado = montoInicial + ventasEfectivoTotal
    const diferencia = montoReal - montoEsperado
    const observaciones = document.getElementById('observaciones').value.trim()

    try {
        const payloadCierre = {
            usuario_id: currentUserId,
            monto_inicial: montoInicial,
            ventas_efectivo: ventasEfectivoTotal,
            monto_esperado: montoEsperado,
            monto_real: montoReal,
            diferencia: diferencia,
            observaciones: observaciones || null
        }

        // Si hay red, intentar guardar directo; si falla por cualquier
        // motivo (o no hay red desde el inicio), encolar en vez de perder
        // el cierre -- antes, un error acá quedaba solo en consola pero
        // igual se mostraba el ticket de "éxito" sin haber guardado nada.
        let guardadoDirecto = false
        if (navigator.onLine) {
            const { error } = await supabase.from('cierres_caja').insert([payloadCierre])
            guardadoDirecto = !error
            if (error) {
                console.warn("No se pudo guardar el cierre en línea, se encola para reintentar:", error)
            }
        }

        if (!guardadoDirecto) {
            await window.SyncQueue.encolar('cierre_caja', payloadCierre)
        }

        // Llenar resumen en ticket modal de éxito
        const fmt = num => num.toLocaleString('es-GT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
        document.getElementById('ticket-ventas').textContent = `Q${fmt(ventasEfectivoTotal)}`
        document.getElementById('ticket-inicial').textContent = `Q${fmt(montoInicial)}`
        document.getElementById('ticket-esperado').textContent = `Q${fmt(montoEsperado)}`
        document.getElementById('ticket-real').textContent = `Q${fmt(montoReal)}`
        document.getElementById('ticket-diferencia').textContent = `Q${fmt(diferencia)}`

        document.getElementById('modal-cierre-exito')?.classList.remove('hidden')

    } catch (err) {
        console.error("Error al procesar cierre:", err)
        alert("Ocurrió un error al guardar el cierre de caja: " + (err.message || err))
    } finally {
        btnGuardar.innerHTML = textoOrig
        btnGuardar.disabled = false
    }
})

// Imprimir Ticket
document.getElementById('btn-imprimir-cierre')?.addEventListener('click', () => {
    window.print()
})

// Finalizar y salir a la caja POS
document.getElementById('btn-finalizar-cierre')?.addEventListener('click', () => {
    window.location.href = 'pos.html'
})

document.getElementById('btn-logout')?.addEventListener('click', async () => {
    await window.AuthGuard.cerrarSesion(supabase)
    window.location.href = 'index.html'
})

// Inicializar
validarSesion()
