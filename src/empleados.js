const { createClient } = window.supabase

const supabaseUrl = 'https://tioqayfuqigkrakxlecx.supabase.co'
const supabaseKey = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InRpb3FheWZ1cWlna3Jha3hsZWN4Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODYxNTE5NDksImV4cCI6MjEwMTcyNzk0OX0.HD_36_xe7Ms7_K0hefJ_H3vKx1SPnmvMeML55kcINUI'
const supabase = createClient(supabaseUrl, supabaseKey)

// Estado Global
let todosLosEmpleados = []
let sessionUsuario = null

// 1. Guard de Autenticación y Verificación de Rol Admin
async function validarAccesoAdmin() {
    const datos = await window.AuthGuard.requireSession(supabase, {
        rolPermitido: 'admin',
        redirectRolInvalido: 'pos.html',
        alertaRolInvalido: 'Acceso denegado. Área exclusiva para administración.',
    })
    if (!datos) return

    sessionUsuario = { id: datos.user_id, email: datos.email }

    // Mostrar nombre del usuario e iniciales en el Header
    const nombreUsuario = datos.nombre_completo || datos.email || 'Administrador'
    const userInfoEl = document.getElementById('usuario-info') || document.getElementById('user-email') || document.getElementById('admin-email') || document.getElementById('cajero-email')
    if (userInfoEl) {
        userInfoEl.textContent = nombreUsuario
    }

    const avatarInitialsEl = document.getElementById('user-avatar-initials')
    if (avatarInitialsEl && nombreUsuario) {
        const partes = nombreUsuario.trim().split(' ')
        const iniciales = partes.length >= 2 
            ? (partes[0][0] + partes[1][0]).toUpperCase() 
            : nombreUsuario.substring(0, 2).toUpperCase()
        avatarInitialsEl.textContent = iniciales
    }

    // Cargar Lista de Empleados
    await cargarEmpleados()
}

// 2. Data Fetching: Obtener todos los registros de perfiles ordenados por rol
async function cargarEmpleados() {
    const tablaEl = document.getElementById('tabla-empleados')
    const countEl = document.getElementById('empleados-count')

    if (tablaEl) {
        tablaEl.innerHTML = UI.filasCarga(5, 4)
    }

    try {
        const { data: perfiles, error } = await supabase
            .from('perfiles')
            .select('*')
            .order('rol', { ascending: true })

        if (error) throw error

        todosLosEmpleados = perfiles || []

        if (countEl) {
            countEl.textContent = todosLosEmpleados.length
        }

        renderTablaEmpleados(todosLosEmpleados)

    } catch (err) {
        console.error("Error al cargar empleados:", err)
        if (tablaEl) {
            tablaEl.innerHTML = UI.filaError(5, UI.esc(err.message))
        }
    }
}

// 3. Renderizar Tabla de Empleados con filtro y formateo
function renderTablaEmpleados(lista) {
    const tablaEl = document.getElementById('tabla-empleados')
    const searchVal = (document.getElementById('input-busqueda-empleado')?.value || '').toLowerCase().trim()

    if (!tablaEl) return

    let filtrados = lista
    if (searchVal) {
        filtrados = lista.filter(emp => {
            const nombre = (emp.nombre_completo || '').toLowerCase()
            const correo = (emp.correo || emp.email || '').toLowerCase()
            const rol = (emp.rol || '').toLowerCase()
            return nombre.includes(searchVal) || correo.includes(searchVal) || rol.includes(searchVal)
        })
    }

    if (filtrados.length === 0) {
        tablaEl.innerHTML = searchVal
            ? UI.filaVacia(5, 'Sin coincidencias', 'Prueba con otro nombre, correo o rol.', 'buscar')
            : UI.filaVacia(5, 'Sin empleados registrados', '', 'empleados')
        return
    }

    tablaEl.innerHTML = filtrados.map(emp => {
        const correo = emp.correo || emp.email || (emp.id === sessionUsuario?.id ? sessionUsuario.email : '')
        const nombre = emp.nombre_completo || 'Sin nombre'
        const pin = emp.pin_autorizacion || ''

        return `
            <tr>
                <td class="main">${UI.esc(nombre)}</td>
                <td>${correo ? UI.esc(correo) : '<span class="text-ink-3">No disponible</span>'}</td>
                <td>${emp.rol === 'admin' ? '<span class="badge badge-ok">Administrador</span>' : '<span class="badge badge-neutral">Vendedor</span>'}</td>
                <td>
                    <div class="flex items-center gap-1">
                        <span class="pin-text min-w-[4.5rem] font-medium" data-pin="${UI.esc(pin)}">••••</span>
                        <button type="button" class="btn-toggle-pin btn btn-ghost btn-icon btn-sm" aria-label="Ver PIN de ${UI.esc(nombre)}" aria-pressed="false">${UI.icono('ver')}</button>
                    </div>
                </td>
                <td class="acts"><button type="button" data-id="${emp.id}" class="btn-editar-empleado btn btn-secondary btn-sm">Editar</button></td>
            </tr>`
    }).join('')

    // Bind Toggle PIN Buttons
    tablaEl.querySelectorAll('.btn-toggle-pin').forEach(btn => {
        btn.addEventListener('click', (e) => {
            const container = e.currentTarget.closest('td')
            const pinSpan = container?.querySelector('.pin-text')
            if (!pinSpan) return

            const actualPin = pinSpan.getAttribute('data-pin') || ''
            const mostrar = pinSpan.textContent.trim() === '••••'
            pinSpan.textContent = mostrar ? (actualPin || 'Sin PIN') : '••••'
            e.currentTarget.innerHTML = UI.icono(mostrar ? 'ocultar' : 'ver')
            e.currentTarget.setAttribute('aria-pressed', String(mostrar))
        })
    })

    // Bind Editar Buttons
    tablaEl.querySelectorAll('.btn-editar-empleado').forEach(btn => {
        btn.addEventListener('click', (e) => {
            const id = e.currentTarget.getAttribute('data-id')
            abrirModalEditarEmpleado(id)
        })
    })
}

// 4. Abrir Modal de Edición de Empleado
function abrirModalEditarEmpleado(perfilId) {
    const emp = todosLosEmpleados.find(e => e.id === perfilId)
    if (!emp) return

    const modal = document.getElementById('modal-empleado')
    const inputId = document.getElementById('perfil_id')
    const inputNombre = document.getElementById('nombre_completo')
    const selectRol = document.getElementById('rol')
    const inputPin = document.getElementById('pin_autorizacion')
    const inputCorreoDisp = document.getElementById('emp-correo-display')

    if (inputId) inputId.value = emp.id
    if (inputCorreoDisp) {
        inputCorreoDisp.value = emp.correo || emp.email || (emp.id === sessionUsuario?.id ? sessionUsuario.email : 'No disponible')
    }
    if (inputNombre) inputNombre.value = emp.nombre_completo || ''
    if (selectRol) selectRol.value = emp.rol || 'vendedor'
    if (inputPin) inputPin.value = emp.pin_autorizacion || ''

    if (modal) {
        modal.classList.remove('hidden')
        modal.classList.add('flex')
    }
}

// 5. Cerrar Modal
function cerrarModalEmpleado() {
    const modal = document.getElementById('modal-empleado')
    if (modal) {
        modal.classList.add('hidden')
        modal.classList.remove('flex')
    }
}

// 6. Submit Formulario (UPDATE perfiles)
async function guardarCambiosEmpleado(e) {
    e.preventDefault()

    const perfilId = document.getElementById('perfil_id')?.value
    const nombreCompleto = document.getElementById('nombre_completo')?.value.trim()
    const rol = document.getElementById('rol')?.value
    const pinAutorizacion = document.getElementById('pin_autorizacion')?.value.trim()

    if (!perfilId) {
        UI.aviso("No se seleccionó un perfil válido.", "error")
        return
    }

    if (!nombreCompleto) {
        UI.aviso("El nombre completo es requerido.", "error")
        return
    }

    if (pinAutorizacion && !/^\d{1,4}$/.test(pinAutorizacion)) {
        UI.aviso("El PIN de autorización debe tener máximo 4 dígitos numéricos.", "error")
        return
    }

    const btnSubmit = document.getElementById('btn-guardar-empleado')
    if (btnSubmit) {
        btnSubmit.disabled = true
        btnSubmit.textContent = 'Guardando…'
    }

    try {
        const { error } = await supabase
            .from('perfiles')
            .update({
                nombre_completo: nombreCompleto,
                rol: rol,
                pin_autorizacion: pinAutorizacion || null
            })
            .eq('id', perfilId)

        if (error) throw error

        UI.aviso('Cambios guardados.')
        cerrarModalEmpleado()
        await cargarEmpleados()

    } catch (err) {
        console.error("Error al actualizar perfil:", err)
        UI.aviso(`Error al guardar: ${err.message}`, "error")
    } finally {
        if (btnSubmit) {
            btnSubmit.disabled = false
            btnSubmit.textContent = 'Guardar cambios'
        }
    }
}

// 7. Event Listeners de la interfaz
document.addEventListener('DOMContentLoaded', () => {
    // Validar acceso inicial
    validarAccesoAdmin()

    // Búsqueda en tiempo real
    document.getElementById('input-busqueda-empleado')?.addEventListener('input', () => {
        renderTablaEmpleados(todosLosEmpleados)
    })

    // Listeners del Modal
    document.getElementById('btn-cerrar-modal-empleado-x')?.addEventListener('click', cerrarModalEmpleado)
    document.getElementById('btn-cancelar-modal')?.addEventListener('click', cerrarModalEmpleado)
    document.getElementById('form-empleado')?.addEventListener('submit', guardarCambiosEmpleado)

    // Cerrar modal al hacer clic en el backdrop
    document.getElementById('modal-empleado')?.addEventListener('click', (e) => {
        if (e.target.id === 'modal-empleado') {
            cerrarModalEmpleado()
        }
    })

    // Logout
    document.getElementById('btn-logout')?.addEventListener('click', async () => {
        await window.AuthGuard.cerrarSesion(supabase)
        window.location.href = 'index.html'
    })
})
