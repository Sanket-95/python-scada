const grpc       = require('@grpc/grpc-js');
const protoLoader = require('@grpc/proto-loader');
const path        = require('path');

const PROTO_PATH  = path.join(__dirname, '..', 'dotnet-grpc', 'proto', 'tag.proto');
const SERVER_ADDR = 'localhost:50055';

// ── Load proto ────────────────────────────────────────────────────────────────
const packageDef = protoLoader.loadSync(PROTO_PATH, {
  keepCase:    true,
  longs:       String,
  enums:       String,
  defaults:    true,
  oneofs:      true,
});
const proto = grpc.loadPackageDefinition(packageDef).scada;

// ── Connect ───────────────────────────────────────────────────────────────────
const client = new proto.TagService(SERVER_ADDR, grpc.credentials.createInsecure());

console.log(`\n  SCADA backend — connecting to ${SERVER_ADDR} …\n`);

// ── Watch stream — logs every tag change as it arrives ────────────────────────
function startWatch() {
  const stream = client.Watch({});

  stream.on('data', (event) => {
    console.log('\n  [RAW]', JSON.stringify(event));

    const tag = event.tag;
    const ts  = tag.timestamp
      ? new Date(tag.timestamp).toLocaleTimeString()
      : new Date().toLocaleTimeString();

    console.log(`  [EXTRACTED]  [${ts}]  ${tag.name.padEnd(32)} = ${tag.value}`);
  });

  stream.on('error', (err) => {
    if (err.code === grpc.status.UNAVAILABLE) {
      console.warn('  [WARN] server unavailable — retrying in 3 s…');
      setTimeout(startWatch, 3000);
    } else {
      console.error('  [ERR]', err.message);
    }
  });

  stream.on('end', () => {
    console.log('  [INFO] stream ended — reconnecting in 3 s…');
    setTimeout(startWatch, 3000);
  });
}

startWatch();
