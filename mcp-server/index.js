'use strict';

const constants = require('./lib/constants');
const storage = require('./lib/storage');
const mongoSync = require('./lib/mongoSync');
const parser = require('./lib/parser');
const typeSerializers = require('./lib/typeSerializers');
const validator = require('./lib/validator');
const xmlValidator = require('./lib/xmlValidator');
const decompiler = require('./lib/decompiler');
const compiler = require('./lib/compiler');
const tools = require('./lib/tools');
const docs = require('./lib/docs');
const mcpProtocol = require('./lib/mcpProtocol');
const seed = require('./lib/seed');

module.exports = {
  constants,
  storage,
  mongoSync,
  parser,
  typeSerializers,
  validator,
  xmlValidator,
  decompiler,
  compiler,
  tools,
  docs,
  mcpProtocol,
  seed,
};
