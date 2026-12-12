'use strict';

const os = require('node:os');

/**
 * A model's own process (llama-server, and stable-diffusion.cpp for images) runs below normal priority, so the window
 * and the person's other programs get the processor first: a model working on the processor takes every core it can,
 * and the window's animations dropped frames while it did. The model still has every core nothing else wants, so on an
 * otherwise idle computer it is as fast as before. On Linux a priority belongs to each thread and new threads take their
 * creator's, so it is set as soon as the process starts, before the engine starts its workers.
 */
function lowerPriority(pid, setPriority = os.setPriority) {
  if (!pid) return false;
  try {
    setPriority(pid, os.constants.priority.PRIORITY_BELOW_NORMAL);
    return true;
  } catch {
    return false; // not allowed here (some sandboxes): it runs at normal priority, as before
  }
}

module.exports = { lowerPriority };
