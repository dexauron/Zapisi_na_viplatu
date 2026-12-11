// Совместимый вход обработчика: бизнес-правила и SQL находятся в отдельных слоях.
'use strict';
const service=require('./services/accounts.cjs');
const {createAccountsRepository}=require('./repositories/accounts.cjs');
module.exports={
 initialize:(db,...args)=>service.initialize(createAccountsRepository(db),...args),
 syncLinks:(db,...args)=>service.syncLinks(createAccountsRepository(db),...args),
 admin:(db,...args)=>service.admin(createAccountsRepository(db),...args),
 transportFile:service.transportFile
};
