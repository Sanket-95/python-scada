using Grpc.Core;
using ScadaServer;
using ScadaServer.Services;

const int PORT = 50055;

var store  = new TagStore();
var server = new Server
{
    Services = { ScadaGrpc.TagService.BindService(new TagServiceImpl(store)) },
    Ports    = { new ServerPort("0.0.0.0", PORT, ServerCredentials.Insecure) },
};
server.Start();

ConsoleMenu.Run(store, PORT);

await server.ShutdownAsync();
