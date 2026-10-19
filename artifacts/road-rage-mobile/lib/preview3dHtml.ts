/**
 * Self-contained HTML page for the photorealistic 3D destination preview.
 *
 * Renders Google Photorealistic 3D Tiles with CesiumJS (CDN) and slowly
 * orbits the destination — a cinematic flyover like Google Maps' immersive
 * view. Loaded into a WebView (native) or iframe (web).
 *
 * Pure module: no native imports, no '@/' imports (esbuild test rule).
 */

export function build3DPreviewHtml(lat: number, lon: number, key: string): string {
  const safeLat = Number(lat);
  const safeLon = Number(lon);
  const safeKey = encodeURIComponent(key);
  return `<!doctype html>
<html>
<head>
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1">
<script src="https://cesium.com/downloads/cesiumjs/releases/1.126/Build/Cesium/Cesium.js"></script>
<link href="https://cesium.com/downloads/cesiumjs/releases/1.126/Build/Cesium/Widgets/widgets.css" rel="stylesheet">
<style>
  html,body,#c{margin:0;padding:0;height:100%;background:#000;overflow:hidden}
  #spin{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;color:#9ca3af;font-family:sans-serif;font-size:14px;background:#000}
  #err{display:none;position:absolute;inset:0;align-items:center;justify-content:center;color:#e5e7eb;font-family:sans-serif;font-size:15px;background:#000;text-align:center;padding:24px}
</style>
</head>
<body>
<div id="c"></div>
<div id="spin">Loading 3D view…</div>
<div id="err">3D imagery isn't available for this spot yet.</div>
<script>
(function () {
  function fail() {
    document.getElementById('spin').style.display = 'none';
    document.getElementById('err').style.display = 'flex';
    if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage('error');
  }
  try {
    var viewer = new Cesium.Viewer('c', {
      baseLayerPicker: false, geocoder: false, homeButton: false,
      sceneModePicker: false, timeline: false, animation: false,
      navigationHelpButton: false, fullscreenButton: false,
      infoBox: false, selectionIndicator: false, baseLayer: false,
    });
    viewer.scene.globe.show = false;
    Cesium.Cesium3DTileset.fromUrl(
      'https://tile.googleapis.com/v1/3dtiles/root.json?key=${safeKey}',
      { showCreditsOnScreen: true } // Google attribution is required
    ).then(function (ts) {
      viewer.scene.primitives.add(ts);
      var center = Cesium.Cartesian3.fromDegrees(${safeLon}, ${safeLat}, 60);
      viewer.camera.lookAt(center, new Cesium.HeadingPitchRange(0, Cesium.Math.toRadians(-32), 520));
      // Slow cinematic orbit around the destination.
      viewer.clock.onTick.addEventListener(function () {
        viewer.camera.rotateRight(0.0012);
      });
      // Hide the spinner once tiles actually stream in.
      var off = ts.tileLoad.addEventListener(function () {
        document.getElementById('spin').style.display = 'none';
        off();
      });
      // Safety: never leave the spinner up forever.
      setTimeout(function () { document.getElementById('spin').style.display = 'none'; }, 12000);
    }).catch(fail);
  } catch (e) { fail(); }
})();
</script>
</body>
</html>`;
}
