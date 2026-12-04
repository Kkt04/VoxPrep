"use strict";
const express = require("express");
void express;
const mod = require("./dist/vercel.cjs");
module.exports = mod.default || mod;
