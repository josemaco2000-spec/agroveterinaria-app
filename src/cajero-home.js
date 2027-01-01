const { createClient } = window.supabase

const supabaseUrl = 'https://tioqayfuqigkrakxlecx.supabase.co'
const supabaseKey = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InRpb3FheWZ1cWlna3Jha3hsZWN4Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODYxNTE5NDksImV4cCI6MjEwMTcyNzk0OX0.HD_36_xe7Ms7_K0hefJ_H3vKx1SPnmvMeML55kcINUI'
const supabase = createClient(supabaseUrl, supabaseKey)

let catalogoPresentaciones = []

// 1. Guard de Autenticación y Rol
async function validarSesion() {
    const datos = await window.AuthGuard.requireSession(supabase, {
        rolExcluido: 'admin',
        redirectRolInvalido: 'admin.html',
    })
    if (!datos) return

    // Mostrar nombre completo del cajero
    const cajeroEmailEl = document.getElementById('cajero-email') || document.getElementById('user-email') || document.getElementById('admin-email') || document.getElementById('usuario-info')
    if (cajeroEmailEl) {
        cajeroEmailEl.textContent = datos.nombre_completo || datos.email || 'Usuario'
    }
}

// 2. Inicializar Event Listeners de las Tarjetas de Navegación
function inicializarNavegacion() {
    const cardNuevaVenta = document.getElementById('card-nueva-venta')
    const cardBuscarCliente = document.getElementById('card-buscar-cliente')
    const cardConsultarPrecio = document.getElementById('card-consultar-precio')
    const cardCierreCaja = document.getElementById('card-cierre-caja')
    const btnLogout = document.getElementById('btn-logout')

    if (cardNuevaVenta) {
        cardNuevaVenta.addEventListener('click', () => {
            window.location.href = 'cajero-pos.html'
        })
    }

    if (cardBuscarCliente) {
        cardBuscarCliente.addEventListener('click', () => {
            window.location.href = 'cajero-clientes.html'
        })
    }

    if (cardConsultarPrecio) {
        cardConsultarPrecio.addEventListener('click', () => {
            searchPrecioInput?.focus()
        })
    }

    if (cardCierreCaja) {
        cardCierreCaja.addEventListener('click', () => {
            window.location.href = 'cajero-cierre.html'
        })
    }

    if (btnLogout) {
        btnLogout.addEventListener('click', async () => {
            await window.AuthGuard.cerrarSesion(supabase)
            window.location.href = 'index.html'
        })
    }
}

// 3. Consulta de precios
const searchPrecioInput = document.getElementById('search-precio')
const resultadosPrecioContainer = document.getElementById('resultados-precio')
let cargandoPrecios = false

// El catálogo se pide hasta que alguien va a buscar.
async function cargarCatalogoPrecios() {
    if (cargandoPrecios || catalogoPresentaciones.length > 0) return
    cargandoPrecios = true
    if (!resultadosPrecioContainer) return

    resultadosPrecioContainer.innerHTML = `<table class="tbl"><tbody>${UI.filasCarga(3)}</tbody></table>`

    try {
        const { data, error } = await supabase
            .from('presentaciones')
            .select(`
                *,
                productos (
                    id,
                    nombre,
                    codigo_barras,
                    imagen_url
                )
            `)
            .order('nombre_presentacion', { ascending: true })

        if (error) throw error

        catalogoPresentaciones = (data || []).filter(p => p.usable_en_venta !== false)
        renderizarPrecios(searchPrecioInput.value)
    } catch (err) {
        console.error("Error al cargar presentaciones para consulta de precio:", err)
        resultadosPrecioContainer.innerHTML = UI.vacio('No se pudieron cargar los precios', 'Revisa la conexión y vuelve a tocar el buscador.', 'alerta')
    } finally {
        cargandoPrecios = false
    }
}

function renderizarPrecios(filtroText) {
    if (!resultadosPrecioContainer) return

    const query = filtroText.toLowerCase().trim()

    const filtrados = catalogoPresentaciones.filter(item => {
        if (!query) return true

        const nombrePres = (item.nombre_presentacion || '').toLowerCase()
        const nombreProd = (item.productos?.nombre || '').toLowerCase()
        const codigoProd = (item.productos?.codigo_barras || '').toLowerCase()

        return nombrePres.includes(query) || nombreProd.includes(query) || codigoProd.includes(query)
    })

    if (filtrados.length === 0) {
        resultadosPrecioContainer.innerHTML = UI.vacio('Ningún producto coincide', 'Prueba con otro nombre o con el código de barras.', 'buscar')
        return
    }

    resultadosPrecioContainer.innerHTML = `<table class="tbl"><thead class="sr-only"><tr><th>Producto</th><th>Precio</th></tr></thead><tbody>${filtrados.slice(0, 60).map(item => `
        <tr>
            <td>
                <div class="flex items-center gap-3">
                    <span class="thumb">${item.productos?.imagen_url ? `<img src="${UI.esc(item.productos.imagen_url)}" alt="" loading="lazy">` : UI.icono('producto')}</span>
                    <div><div class="main">${UI.esc(item.productos?.nombre || 'Producto sin nombre')}</div><div class="sub">${UI.esc(item.nombre_presentacion || 'Unidad base')}</div></div>
                </div>
            </td>
            <td class="num text-xl font-semibold">${UI.dinero(item.precio_venta)}</td>
        </tr>`).join('')}</tbody></table>`
        + (filtrados.length > 60 ? `<p class="px-4 py-3 text-sm text-ink-3">Se muestran 60 de ${filtrados.length}. Escribe más para acotar.</p>` : '')
}

if (searchPrecioInput) {
    searchPrecioInput.addEventListener('focus', cargarCatalogoPrecios)
    searchPrecioInput.addEventListener('input', (e) => {
        renderizarPrecios(e.target.value)
    })
}

// Inicializar al cargar la página
document.addEventListener('DOMContentLoaded', () => {
    validarSesion()
    inicializarNavegacion()
    resultadosPrecioContainer.innerHTML = UI.vacio('Busca un producto', 'Verás el precio de cada presentación.', 'buscar')
})
