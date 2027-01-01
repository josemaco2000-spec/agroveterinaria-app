# Sistema de diseño de Campo Alto

Interfaz de trabajo para el mostrador y la oficina de una agroveterinaria. Se usa durante horas: la prioridad es leer rápido, no equivocarse y cobrar sin buscar botones.

## Dónde vive cada cosa

| Archivo | Contiene |
|---|---|
| `src/styles/input.css` | Variables de color (claro y oscuro) y clases de componentes |
| `tailwind.config.js` | Las variables como colores de Tailwind, tamaños de letra y sombras |
| `src/ui.js` | Navegación, íconos, avisos, confirmaciones, formato de dinero, estados vacíos |
| `src/pos-vista.js` | Presentación compartida por los dos puntos de venta |

Después de cambiar clases o archivos de `src/`, ejecutar `npm run build`: genera el CSS y la versión del service worker. Sin ese paso, los equipos ya instalados siguen mostrando lo anterior.

## Color

Se usan los nombres, nunca valores sueltos ni `dark:`; el tema oscuro cambia las variables.

| Nombre | Uso |
|---|---|
| `canvas`, `surface`, `raised`, `sunken` | Fondo, paneles, encabezados de tabla, zonas hundidas |
| `line`, `line-strong` | Divisiones; bordes de controles |
| `ink`, `ink-2`, `ink-3` | Texto principal, secundario y de apoyo |
| `brand`, `brand-soft`, `brand-ink` | Acción principal, selección y texto en verde |
| `ok`, `warn`, `danger`, `info` | Estados, siempre con texto además del color |
| `rail` | Navegación |

El verde de marca señala la acción principal y lo seleccionado. Si dos botones de una misma zona son verdes, uno sobra.

## Letra y medidas

- Una sola familia, Archivo, servida desde `src/assets/fonts/` para que funcione sin internet. Números tabulares en toda la app.
- Títulos en minúscula normal. Sin etiquetas en mayúsculas ni rótulos sobre los títulos. Excepción: los tipos de movimiento del Kardex, que son códigos.
- Controles de 36 px, 44 px en pantallas táctiles. Radio de 4 a 6 px en controles y 8 px en paneles.

## Componentes

- **Página:** `.content` > `.page-head` (título y acciones) > `.page`.
- **Panel:** `.panel` con `.panel-head`. No se anidan paneles.
- **Cifras:** `.figures` / `.figure`, en una sola franja. No una tarjeta por dato.
- **Estado de cuenta:** `.ledger`, concepto a la izquierda y monto a la derecha.
- **Tablas:** `.tbl` dentro de `.tbl-wrap`; `.num` para montos, `.main` para el dato que identifica la fila, `.sub` para el secundario, `.acts` para acciones e `.is-void` para anulados. Con `.tbl-stack`, en celular cada fila se apila con el nombre de su columna; `.tbl-stack-lg` lo hace también en tableta. No fijar columnas encima de montos: los recortan.
- **Botones:** `.btn` con `-primary`, `-secondary`, `-ghost`, `-danger` o `-danger-ghost`.
- **Estados:** `.badge-ok` (facturada, recibida), `-warn` (pendiente, cerca del límite), `-danger` (anulada, vencido, sobre el límite), `-neutral`, `-info`.
- **Ventanas:** `.modal` > `.modal-box` con `-head`, `-body` y `-foot`. `data-foco` marca el primer campo y `data-escape` las cierra con Escape.
- **Íconos:** `<i data-icono="nombre"></i>` o `UI.icono('nombre')`. Nunca emojis.

## Comportamiento

- Lo que salió bien se informa con `UI.aviso`. Un error del servidor al guardar una venta, compra, abono o producto usa `alert`, para que no pase inadvertido.
- Lo destructivo pide confirmación (`UI.confirmar`) y dice qué se pierde. Editar o anular ventas, compras y productos pide además PIN y motivo (`edicion.js`).
- Toda tabla tiene tres estados: cargando (`UI.filasCarga`), vacía (`UI.filaVacia`) y con error (`UI.filaError`).
- Todo texto que viene de la base de datos pasa por `UI.esc` antes de entrar al HTML.
- La tecla `/` lleva al buscador de la pantalla.
