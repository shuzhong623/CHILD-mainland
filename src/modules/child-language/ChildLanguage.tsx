import React, { useState, useRef, useEffect } from "react"
import { speakText } from "../../services/ttsService"

// 原样复制自 child-language-mvp/client/src/App.jsx
export default function ChildLanguage() {
  const [rawText, setRawText] = useState("")
  const [correctedText, setCorrectedText] = useState("")
  const [sentences, setSentences] = useState<string[]>([])
  const [scores, setScores] = useState<Record<number, { score: number; feedback: string }>>({})
  const [history, setHistory] = useState<any[]>([])
  const [loading, setLoading] = useState(false)
  const [isRecording, setIsRecording] = useState(false)
  const [useMediaRecorder, setUseMediaRecorder] = useState(false)

  const recognitionRef = useRef<any>(null)
  const requestIdRef = useRef(0)
  const mediaRecorderRef = useRef<MediaRecorder | null>(null)
  const audioChunksRef = useRef<Blob[]>([])

  useEffect(() => {
    const saved = localStorage.getItem("practiceHistory")
    if (saved) setHistory(JSON.parse(saved))

    // On Android/mobile, skip Web Speech API entirely — it often shows
    // a system "voice search discontinued" dialog that confuses users.
    // Use MediaRecorder + Gemini transcription instead.
    const isAndroid = /android/i.test(navigator.userAgent)
    const isMobile = /mobile|iphone|ipad/i.test(navigator.userAgent)
    const SpeechRecognition =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition
    if (!SpeechRecognition || isAndroid || isMobile) {
      setUseMediaRecorder(true)
    }
  }, [])

  const saveToHistory = (entry: any) => {
    const newHistory = [entry, ...history]
    setHistory(newHistory)
    localStorage.setItem("practiceHistory", JSON.stringify(newHistory))
  }

  const clearHistory = () => {
    localStorage.removeItem("practiceHistory")
    setHistory([])
  }

  // ---- Speech Recognition via Web Speech API ----
  const startWebSpeechRecording = () => {
    const SpeechRecognition =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition

    try {
      const recognition = new SpeechRecognition()
      recognition.lang = "zh-CN"
      recognition.continuous = true
      recognition.interimResults = true

      recognition.onresult = (event: any) => {
        let finalText = ""
        for (let i = 0; i < event.results.length; i++) {
          finalText += event.results[i][0].transcript
        }
        setRawText(finalText)
      }

      recognition.onerror = (event: any) => {
        console.error("Speech recognition error:", event.error)
        if (event.error === "not-allowed" || event.error === "service-not-available" || event.error === "aborted") {
          // Fall back to MediaRecorder on persistent errors
          setUseMediaRecorder(true)
          setIsRecording(false)
          startMediaRecording()
          return
        }
        if (event.error !== "no-speech") {
          // Silently switch to MediaRecorder (no alert — in mainland China, 
          // "network" errors from Web Speech API are expected)
          console.warn(`语音识别出错: ${event.error}，自动切换到备用录音模式`)
          setUseMediaRecorder(true)
          startMediaRecording()
        }
        setIsRecording(false)
      }

      recognition.onend = () => {
        setIsRecording(false)
      }

      recognition.start()
      recognitionRef.current = recognition
      setIsRecording(true)
    } catch (err: any) {
      console.error(err)
      // Fall back to MediaRecorder
      setUseMediaRecorder(true)
      startMediaRecording()
    }
  }

  // ---- Speech Recognition via MediaRecorder + Gemini Transcription ----
  const startMediaRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const mediaRecorder = new MediaRecorder(stream)
      audioChunksRef.current = []

      mediaRecorder.ondataavailable = (e) => {
        if (e.data.size > 0) audioChunksRef.current.push(e.data)
      }

      mediaRecorder.onstop = async () => {
        stream.getTracks().forEach(t => t.stop())
        const audioBlob = new Blob(audioChunksRef.current, { type: 'audio/webm' })
        
        // Transcribe using Gemini
        const reader = new FileReader()
        reader.onloadend = async () => {
          const base64 = (reader.result as string).split(',')[1]
          try {
            const response = await fetch('/api/gemini', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                model: 'gemini-2.5-flash',
                contents: [{
                  parts: [
                    { text: '请准确转录这段中文语音。只输出转录文字，不要输出其他任何内容。' },
                    { inlineData: { mimeType: 'audio/webm', data: base64 } },
                  ],
                }],
                generationConfig: { temperature: 0.1 },
              }),
            })
            const data = await response.json()
            const transcribed = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || ''
            if (transcribed && transcribed !== '...' && transcribed.length > 0) {
              setRawText(transcribed)
            }
          } catch (e) {
            console.error('Transcription error:', e)
            alert('语音转录失败，请重试')
          }
        }
        reader.readAsDataURL(audioBlob)
      }

      mediaRecorder.start()
      mediaRecorderRef.current = mediaRecorder
      setIsRecording(true)
    } catch (e) {
      console.error('MediaRecorder error:', e)
      alert('无法获取麦克风权限，请检查浏览器设置')
    }
  }

  const startRecording = () => {
    if (useMediaRecorder) {
      startMediaRecording()
    } else {
      startWebSpeechRecording()
    }
  }

  const stopRecording = async () => {
    // Stop Web Speech API recognition
    if (recognitionRef.current) {
      recognitionRef.current.stop()
      recognitionRef.current = null
    }
    // Stop MediaRecorder
    if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
      mediaRecorderRef.current.stop()
      mediaRecorderRef.current = null
    }
    setIsRecording(false)

    if (!rawText) return
    setLoading(true)

    const currentRequestId = ++requestIdRef.current
    setCorrectedText("")
    setSentences([])
    setScores({})

    const res = await fetch("/api/analyzeExpression", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: rawText })
    })

    const data = await res.json()
    if (currentRequestId !== requestIdRef.current) return
    const corrected = data.structure["修改后完整表达"]
    setCorrectedText(corrected)

    const engRes = await fetch("/api/generateEnglish", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ correctedText: corrected })
    })

    const engData = await engRes.json()
    if (currentRequestId !== requestIdRef.current) return
    setSentences(engData.sentences)

    saveToHistory({
      time: new Date().toLocaleString(),
      rawText,
      correctedText: corrected,
      sentences: engData.sentences
    })

    setLoading(false)
  }

  const speakSentence = async (sentence: string) => {
    try {
      await speakText(sentence)
    } catch (e) {
      console.error('TTS playback failed:', e)
    }
  }

  const practiceSentence = (sentence: string, index: number) => {
    const SpeechRecognition =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition

    if (!SpeechRecognition) {
      // Fallback: use MediaRecorder + Gemini for English practice scoring
      practiceWithMediaRecorder(sentence, index)
      return
    }

    try {
      const recognition = new SpeechRecognition()
      recognition.lang = "en-US"
      recognition.interimResults = false

      recognition.onresult = async (event: any) => {
      const spokenText = event.results[0][0].transcript
      const res = await fetch("/api/scoreReading", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          originalSentence: sentence,
          spokenText
        })
      })

      const data = await res.json()
      setScores(prev => ({ ...prev, [index]: data }))
    }

    recognition.onerror = (event: any) => {
      console.error("Practice speech error:", event.error)
      if (event.error !== "no-speech") {
        // Fallback to MediaRecorder
        practiceWithMediaRecorder(sentence, index)
      }
    }

    recognition.start()
    } catch (err: any) {
      practiceWithMediaRecorder(sentence, index)
    }
  }

  const practiceWithMediaRecorder = async (sentence: string, index: number) => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const recorder = new MediaRecorder(stream)
      const chunks: Blob[] = []

      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunks.push(e.data)
      }

      recorder.onstop = async () => {
        stream.getTracks().forEach(t => t.stop())
        const blob = new Blob(chunks, { type: 'audio/webm' })
        const reader = new FileReader()
        reader.onloadend = async () => {
          const base64 = (reader.result as string).split(',')[1]
          try {
            // Transcribe
            const transcribeRes = await fetch('/api/gemini', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                model: 'gemini-2.5-flash',
                contents: [{ parts: [
                  { text: 'Transcribe this English audio accurately. Just output the transcription.' },
                  { inlineData: { mimeType: 'audio/webm', data: base64 } },
                ]}],
                generationConfig: { temperature: 0.1 },
              }),
            })
            const transcribeData = await transcribeRes.json()
            const spokenText = transcribeData.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || ''
            
            if (spokenText && spokenText !== '...') {
              // Score it
              const scoreRes = await fetch("/api/scoreReading", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ originalSentence: sentence, spokenText })
              })
              const scoreData = await scoreRes.json()
              setScores(prev => ({ ...prev, [index]: scoreData }))
            }
          } catch (e) {
            console.error('Practice transcription error:', e)
          }
        }
        reader.readAsDataURL(blob)
      }

      recorder.start()
      // Auto-stop after 5 seconds of recording
      setTimeout(() => {
        if (recorder.state === 'recording') recorder.stop()
      }, 5000)
    } catch (e) {
      alert('无法获取麦克风权限')
    }
  }

  const cardStyle: React.CSSProperties = {
    background: "white",
    padding: 16,
    borderRadius: 16,
    boxShadow: "0 6px 18px rgba(0,0,0,0.08)",
    marginBottom: 20
  }

  const buttonStyle: React.CSSProperties = {
    padding: "10px 16px",
    borderRadius: 20,
    border: "none",
    background: "linear-gradient(135deg,#6dd5fa,#2980b9)",
    color: "white",
    fontWeight: "bold",
    cursor: "pointer",
    marginRight: 8
  }

  return (
    <div
      style={{
        minHeight: "100vh",
        padding: 20,
        background: "linear-gradient(135deg,#f6d365,#fda085)",
        fontFamily: "sans-serif"
      }}
    >
      <div style={{ maxWidth: 600, margin: "auto" }}>
        <h1 style={{ textAlign: "center", color: "#fff" }}>
          🌈 表达小课堂
        </h1>

        {useMediaRecorder && (
          <div style={{
            background: "rgba(255,255,255,0.9)",
            padding: "8px 16px",
            borderRadius: 12,
            marginBottom: 12,
            fontSize: 12,
            color: "#666",
            textAlign: "center"
          }}>
            📱 当前使用录音模式（您的浏览器不支持实时语音识别）
          </div>
        )}

        <div style={{ ...cardStyle, textAlign: "center" }}>
          <button 
            style={{ 
              ...buttonStyle, 
              background: isRecording ? "#ff6b6b" : "linear-gradient(135deg,#6dd5fa,#2980b9)",
              animation: isRecording ? "mic-pulse 1s ease-in-out infinite" : "none"
            }} 
            onClick={isRecording ? stopRecording : startRecording}
          >
            {isRecording ? "🔴 录音中..." : "🎤 开始说"}
          </button>
          <button
            style={buttonStyle}
            onClick={stopRecording}
            disabled={loading}
          >
            {loading ? "生成中..." : "✨ 生成"}
          </button>
          <button
            style={{ ...buttonStyle, background: "#ff6b6b" }}
            onClick={clearHistory}
          >
            🗑 清除历史
          </button>
        </div>

        {rawText && (
          <div style={cardStyle}>
            <h3>📝 原始表达</h3>
            <p>{rawText}</p>
          </div>
        )}

        {correctedText && (
          <div style={cardStyle}>
            <h3>📚 整理后表达</h3>
            <p>{correctedText}</p>
          </div>
        )}

        {sentences.length > 0 && (
          <div style={cardStyle}>
            <h3>🗣 英语跟读</h3>
            {sentences.map((sentence, index) => (
              <div key={index} style={{ marginBottom: 15 }}>
                <div style={{ fontSize: 16 }}>
                  {sentence}
                </div>
                <div style={{ marginTop: 6 }}>
                  <button
                    style={{ ...buttonStyle, padding: "6px 12px" }}
                    onClick={() => speakSentence(sentence)}
                  >
                    🔊
                  </button>
                  <button
                    style={{ ...buttonStyle, padding: "6px 12px" }}
                    onClick={() => practiceSentence(sentence, index)}
                  >
                    🎤 跟读
                  </button>
                </div>

                {scores[index] && (
                  <div style={{ marginTop: 5 }}>
                    ⭐ {scores[index].score}
                    <br />
                    💬 {scores[index].feedback}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        {history.length > 0 && (
          <div style={cardStyle}>
            <h3>📖 历史记录</h3>
            {history.map((item, i) => (
              <div key={i} style={{ marginBottom: 10 }}>
                <div style={{ fontSize: 12, color: "#888" }}>
                  {item.time}
                </div>
                <div>{item.rawText}</div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
