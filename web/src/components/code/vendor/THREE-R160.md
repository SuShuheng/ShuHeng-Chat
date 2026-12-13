# Offline Three.js for isolated HTML previews

The unchanged `build/three.module.min.js` and MIT license are from the
[`three@0.160.0` npm package](https://www.npmjs.com/package/three/v/0.160.0).
Tarball integrity: `sha512-DLU8lc0zNIPkM7rH5/e1Ks1Z8tWCGRq6g8mPowdDJpw1CFBJMU7UoJjC6PefXW7z//SSl0b2+GCw14LB+uDhng==`.

The native code preview maps only the exact r160 jsDelivr and unpkg module
URLs to this local module. The build emits one bootstrap shared by the two
mobile renderers. Neither the supplied document nor its network permissions
change: non-bundled dependencies are still unavailable, and newer/older
versions are not substituted. WebGL runs in the platform WebView and requires
working GPU support. Do not relax the preview's network or bridge isolation to
add a dependency. Add and test a pinned local copy instead.
