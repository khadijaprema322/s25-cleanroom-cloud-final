// getReadings  -  GET /api/readings   (function key required)
//
// The Cosmos DB input binding in function.json has already run the SQL query
// before this code starts; the result is in context.bindings.readings.
// The code only shapes the HTTP response.

module.exports = async function (context, req) {
  const readings = context.bindings.readings || [];

  context.log(`Returning ${readings.length} reading(s)`);

  context.res = {
    status: 200,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    body: {
      count: readings.length,
      readings: readings
    }
  };
};
