# Vapi

Mini web para gestionar compras, ventas, stock e ingresos mensuales en pesos uruguayos.

## Usar la web publicada

1. Abrí [Vapi](https://santiparris8.github.io/Vapi/).
2. Creá un [token de acceso de GitHub de alcance limitado](https://github.com/settings/personal-access-tokens/new). Elegí el repositorio privado `SantiParris8/Vapi-datos` y asignale **Actions · Read and write** y **Contents · Read**.
3. En Vapi, abrí **Conectar GitHub**, pegá el token y seleccioná **Conectar**. La web recuerda el nombre del repositorio. Al recargar la página hay que volver a ingresar el token.

**Modo local** guarda sus propios registros en ese navegador. Para trabajar con los datos compartidos, conectá GitHub antes de cargar registros.

Las unidades de una compra que queden sin asignar se guardan como **Sin sabor**. La web sugiere marcas, sabores de la marca elegida, proveedores, clientes, vendedores, métodos de pago y conceptos de costos a partir del historial. En **Ingresos**, el importe corresponde a las ventas del mes seleccionado.

## Publicar otra instancia

- Publicá `docs/` desde la rama `main` en **Settings → Pages → Deploy from a branch**.
- Subí este proyecto también a un repositorio de datos **privado**, con **Actions** habilitado y `save.yml` en su rama predeterminada. Si lo llamás igual que el repositorio de Pages más el sufijo `-datos`, Vapi sugerirá su nombre automáticamente.
- La web sirve archivos estáticos. El agente **Guardar en Vapi** valida las operaciones y guarda `data/ledger.json` en GitHub. El historial de Git conserva los cambios. Los datos del repositorio privado quedan fuera de los archivos publicados por Pages.

Para servir la web en local, ejecutá `python -m http.server 8000 --directory docs` y abrí `http://localhost:8000`.
