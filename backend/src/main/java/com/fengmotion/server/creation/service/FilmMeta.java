package com.fengmotion.server.creation.service;

/**
 * 合成实际规格（总帧数、宽高、帧率）。
 */
public record FilmMeta(int durationInFrames, int width, int height, double fps) { }
