// negotiate  -  POST /api/negotiate   (anonymous)
//
// The SignalR client library calls this URL first. The signalRConnectionInfo input
// binding has already created the SignalR service URL and an access token for the
// hub "sensors", so the code only returns it.
// The function MUST be named "negotiate": the client adds /negotiate to the URL itself.

module.exports = async function (context, req, connectionInfo) {
  context.res = { body: connectionInfo };
};
