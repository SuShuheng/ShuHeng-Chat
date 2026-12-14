# Classic Three.js for isolated HTML previews

The unchanged classic build and MIT license come from three 0.158.0
on the official npm registry. Tarball SHA-512 (base64):
TALj4EOpdDPF1henk2Q+s17K61uEAAWQ7TJB68nr7FKxqwyDr3msOt5IWdbGm4TaWKjrtWS8DJJWe9JnvsWOhQ==

The native HTML preview replaces the exact pinned jsDelivr script tag once
in a render-only copy with this local classic build. It executes inline in
place, so the next script can read window.THREE without Internet access or
changes to the sandbox policy. The original message and code export stay
unchanged. The r160 module pathway remains separate.
