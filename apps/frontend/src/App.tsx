import { BrowserRouter, Route, Routes } from "react-router-dom";
import './App.css'
import { Form } from "./components/Form";
import { Toaster } from "sonner";
import { Interview } from "./components/Interview";


function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<Form />} />
        <Route path="/result/:id" element={<Result />} />
        <Route path="/interview/:id" element={<Interview />} />
      </Routes>
      <Toaster />
    </BrowserRouter>
  )
}

export default App
