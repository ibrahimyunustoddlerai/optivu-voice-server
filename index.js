import Fastify from 'fastify';
import WebSocket from '@fastify/websocket';
import formBody from '@fastify/formbody';
import { GoogleGenAI } from '@google/genai';
import dotenv from 'dotenv';
import { SYSTEM_INSTRUCTION, GEMINI_MODEL } from './constants.js';
import { db } from './db.js';

dotenv.config();

const fastify = Fastify({ logger: true });
fastify.register(WebSocket);
fastify.register(formBody);

const PORT = process.env.PORT || 8080;
const API_KEY = process.env.API_KEY;

if (!API_KEY) {
    console.warn("WARNING: API_KEY is missing. Gemini features will fail unless set in environment variables.");
}

const ai = new GoogleGenAI({ apiKey: API_KEY || '' });

// Root route for health check
fastify.get('/', async (request, reply) => {
    return { status: 'Optivu Voice Server Running' };
});

// Twilio Webhook handles the incoming call
fastify.all('/incoming', async (request, reply) => {
    const response = `<?xml version="1.0" encoding="UTF-8"?>
    <Response>
        <Connect>
            <Stream url="wss://${request.headers.host}/media-stream" />
        </Connect>
    </Response>`;
    reply.type('text/xml').send(response);
});

// WebSocket Handler
fastify.register(async (fastify) => {
    fastify.get('/media-stream', { websocket: true }, (connection, req) => {
        console.log("Client connected to media stream");

        let streamSid = null;
        let geminiSession = null;

        // Connect to Gemini
        const connectToGemini = async () => {
            try {
                const tools = [
                    {
                        name: 'bookAppointment',
                        description: 'Book a new appointment',
                        parameters: {
                            type: 'OBJECT',
                            properties: {
                                branchName: { type: 'STRING' },
                                customerName: { type: 'STRING' },
                                dateTime: { type: 'STRING' },
                                reason: { type: 'STRING' },
                                notes: { type: 'STRING' }
                            },
                            required: ['branchName', 'customerName', 'dateTime']
                        }
                    },
                    {
                        name: 'checkAvailability',
                        description: 'Check if time is available',
                        parameters: {
                            type: 'OBJECT',
                            properties: {
                                branchId: { type: 'STRING' },
                                dateTime: { type: 'STRING' }
                            },
                            required: ['branchId', 'dateTime']
                        }
                    }
                ];

                const session = await ai.live.connect({
                    model: GEMINI_MODEL,
                    config: {
                        responseModalities: ['AUDIO'],
                        systemInstruction: SYSTEM_INSTRUCTION,
                        tools: [{ functionDeclarations: tools }],
                        speechConfig: {
                            voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Kore' } }
                        }
                    },
                    callbacks: {
                        onopen: () => {
                            console.log("Connected to Gemini Live");
                            // Greet immediately
                            session.send({ parts: [{ text: "The user is on the line. Say your greeting." }] }); 
                        },
                        onmessage: (msg) => {
                            // 1. Handle Audio Output
                            if (msg.serverContent?.modelTurn?.parts?.[0]?.inlineData) {
                                const base64Audio = msg.serverContent.modelTurn.parts[0].inlineData.data;
                                
                                // Send payload to Twilio
                                if (streamSid) {
                                    const audioData = {
                                        event: "media",
                                        streamSid: streamSid,
                                        media: {
                                            payload: base64Audio 
                                        }
                                    };
                                    connection.socket.send(JSON.stringify(audioData));
                                }
                            }

                            // 2. Handle Tool Calls
                            if (msg.toolCall) {
                                for (const fc of msg.toolCall.functionCalls) {
                                    console.log(`Tool Call: ${fc.name}`);
                                    let result = "Error";
                                    if(fc.name === 'bookAppointment') {
                                        result = db.bookAppointment(fc.args.branchName, fc.args.customerName, fc.args.dateTime, fc.args.reason, fc.args.notes);
                                    } else if (fc.name === 'checkAvailability') {
                                        result = db.checkAvailabilityResult(fc.args.branchId, fc.args.dateTime).message;
                                    }

                                    session.sendToolResponse({
                                        functionResponses: [{
                                            id: fc.id,
                                            name: fc.name,
                                            response: { result: { output: result } }
                                        }]
                                    });
                                }
                            }
                        },
                        onclose: () => console.log("Gemini disconnected")
                    }
                });
                geminiSession = session;
            } catch (err) {
                console.error("Gemini connection error:", err);
            }
        };

        connectToGemini();

        // Handle messages from Twilio
        connection.socket.on('message', async (message) => {
            const data = JSON.parse(message);
            
            if (data.event === 'start') {
                streamSid = data.start.streamSid;
                console.log(`Stream started: ${streamSid}`);
            } else if (data.event === 'media' && geminiSession) {
                const chunk = data.media.payload; 
                // Forward audio to Gemini
                geminiSession.sendRealtimeInput({ 
                    media: { 
                        mimeType: "audio/pcm;rate=8000", 
                        data: chunk 
                    } 
                });
            } else if (data.event === 'stop') {
                console.log('Stream stopped');
            }
        });
    });
});

fastify.listen({ port: PORT, host: '0.0.0.0' }, (err) => {
    if (err) {
        console.error(err);
        process.exit(1);
    }
    console.log(`Server listening at port ${PORT}`);
});