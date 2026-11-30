'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {build}=require('../scripts/github/build-read-schema.cjs');
test('Локальное чтение использует точный текущий набор миграций',()=>assert.equal(fs.readFileSync(path.join(__dirname,'../assets/github/read-schema.sql'),'utf8'),build()));
