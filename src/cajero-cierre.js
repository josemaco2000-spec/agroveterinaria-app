const { createClient } = window.supabase

const supabaseUrl = 'https://tioqayfuqigkrakxlecx.supabase.co'
const supabaseKey = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InRpb3FheWZ1cWlna3Jha3hsZWN4Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODYxNTE5NDksImV4cCI6MjEwMTcyNzk0OX0.HD_36_xe7Ms7_K0hefJ_H3vKx1SPnmvMeML55kcINUI'
const supabase = createClient(supabaseUrl, supabaseKey)

let currentUserId = null

// 1. Guard de Autenticación y Rol
async function validarSesion() {
    const datos = await window.AuthGuard.requireSession(supabase, {
        rolExcluido: 'admin',
        redirectRolInvalido: 'admin.html',
    })
    if (!datos) return

    currentUserId = datos.user_id

    const cajeroEmailEl = document.getElementById('cajero-email') || document.getElementById('user-email') || document.getElementById('admin-email') || document.getElementById('usuario-info')
    if (cajeroEmailEl) {
        cajeroEmailEl.textContent = datos.nombre_completo || datos.email || 'Usuario'
    }
}

// 2. Cálculo en Tiempo Real del Arqueo Ciego
// En centavos: sumar 0.10 + 0.20 con decimales no da 0.30 exacto.
const DENOMINACIONES = [20000, 10000, 5000, 2000, 1000, 500, 100, 50, 25, 10, 5]

function calcularMontoReal() {
    const conteo = DENOMINACIONES.map(centavos => {
        const id = centavos >= 100 ? `cant-${centavos / 100}` : `cant-${centavos}c`
        return { centavos, cantidad: Math.max(0, parseInt(document.getElementById(id)?.value) || 0) }
    })
    const totalReal = conteo.reduce((suma, d) => suma + d.centavos * d.cantidad, 0) / 100

    const totalEl = document.getElementById('total-monto-real')
    if (totalEl) {
        const totalFmt = totalReal.toLocaleString('es-GT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
        totalEl.textContent = `Q ${totalFmt}`
    }

    const breakdown = conteo
        .map(d => `${d.centavos >= 100 ? 'Q' + d.centavos / 100 : d.centavos + 'ctv'}x${d.cantidad}`)
        .join(', ')
    return { totalReal, breakdown }
}

const camposConteo = [...document.querySelectorAll('.input-billete')]
camposConteo.forEach((input, i) => {
    input.addEventListener('input', calcularMontoReal)
    // Enter pasa al siguiente campo: enviar el cierre a medio conteo no se puede deshacer.
    input.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter') return
        e.preventDefault()
        ;(camposConteo[i + 1] || document.getElementById('btn-enviar-cierre')).focus()
    })
})

// 3. Procesar Envió de Cierre de Caja
const formCierreCiego = document.getElementById('form-cierre-ciego')
if (formCierreCiego) {
    formCierreCiego.addEventListener('submit', async (e) => {
        e.preventDefault()

        const btnEnviar = document.getElementById('btn-enviar-cierre')
        const textoOrig = btnEnviar ? btnEnviar.innerHTML : 'ENVIAR CIERRE'
        if (btnEnviar) {
            btnEnviar.disabled = true
            btnEnviar.innerHTML = 'Registrando…'
        }

        try {
            const { totalReal, breakdown } = calcularMontoReal()
            const payloadCierre = {
                usuario_id: currentUserId,
                monto_real: totalReal,
                observaciones: `Arqueo Ciego: ${breakdown}`
            }

            // Si hay red, intentar guardar directo; si falla por cualquier
            // motivo (o no hay red desde el inicio), encolar en vez de
            // perder el conteo de caja -- antes, un error acá se
            // registraba en consola pero igual se mostraba "éxito" sin
            // haber guardado nada.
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

            // Mostrar modal de éxito
            document.getElementById('modal-cierre-exito')?.classList.remove('hidden')

        } catch (err) {
            console.error("Excepción en cierre de caja:", err)
            alert("Error al registrar el cierre: " + (err.message || err))
        } finally {
            if (btnEnviar) {
                btnEnviar.disabled = false
                btnEnviar.innerHTML = textoOrig
            }
        }
    })
}

// 4. Salir y signOut
document.getElementById('btn-salir-cierre')?.addEventListener('click', async () => {
    try {
        await window.AuthGuard.cerrarSesion(supabase)
    } catch (e) {
        console.error("Error al cerrar sesión:", e)
    }
    localStorage.removeItem('adnova_session_offline')
    window.location.href = 'index.html'
})

// Inicialización
document.addEventListener('DOMContentLoaded', () => {
    validarSesion()
})
